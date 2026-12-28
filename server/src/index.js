// Yatzy zu zweit: the server on Cloudflare Workers. Each table is a Durable Object that
// keeps the game state and sends every change to all phones at that table over a WebSocket.
// Each personal code («Meine Tische») is a second, smaller Durable Object.
//
//   GET  /tables/<room>          WebSocket (live) or the current state as JSON
//   POST /tables/<room>/results  finished games to add {results: [...], past}
//   POST /tables/<room>/restore  what was there before «Plätze freigeben» {at}
//   POST /tables/<room>/push     notifications for a seat {seat, id, sub|null, test}
//   GET  /tables/<room>/push?id= what was sent to this phone in the last day {sent: [{tag, at}]}
//   GET  /codes/<code>           the tables saved under a code
//   POST /codes/<code>           merge a phone's list {rooms: [...]} into it
//
// What the server does with the data is in logic.js, the push sending in push.js.

import { DurableObject } from 'cloudflare:workers';
import { ROOM_RE, MAX_BYTES, emptyTable, parseMessage, applyMessage, addResults, keepEmptied, stillKept, keptInfo, restoreKept, KEEP_MS, mergeCode, connectionOf, pushMessages, stillDue, testMessage, forPhone, addSent, SENT_KEEP, turnKey, daytime, reminderMessage } from './logic.js';
import { SEATS } from '../../game.js';
import { subscription, sendPush } from './push.js';

// A phone counts as "looking at the table" while its app is in front and it pinged lately.
const AWAY_AFTER = 45000;
// A notification held back because the app seemed open is checked again after this long. A phone
// that went to the background without saying so (iOS froze it too fast) has stopped pinging by then.
const RECHECK_AFTER = 75000;
// An app that was still in use this long after a change has shown it, also if it was closed since.
const SEEN_AFTER = 2000;
// If it has been your turn this long, one gentle reminder (never at night, see daytime).
// REMIND_MINUTES in the environment shortens it for tests.
const remindAfter = env => Number(env.REMIND_MINUTES || 180) * 60000;
// Whoever knows a personal code gets its tables. So nobody can try them all: this many codes that
// don't exist yet (a new one, or a wrong guess) per internet connection and day.
const NEW_CODES = 10;

export default {
  async fetch(request, env){
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
    const origin = request.headers.get('Origin');
    if (origin && !allowed(env).includes(origin)) return new Response('Forbidden', {status: 403});
    if (Number(request.headers.get('Content-Length') || 0) > MAX_BYTES) return new Response('Too large', {status: 413, headers: cors});

    const {pathname} = new URL(request.url);
    const t = pathname.match(/^\/tables\/([^/]+)(\/results|\/restore|\/push)?$/);
    const c = pathname.match(/^\/codes\/([^/]+)$/);
    const name = (t || c || [])[1];
    if (!name || !ROOM_RE.test(name)) return new Response('Not found', {status: 404, headers: cors});
    const res = t ? await env.TABLES.get(env.TABLES.idFromName(name)).fetch(request) : await askCode(env, name, request);
    if (res.status === 101) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  }
};

// Every question counts first and is given back if the code exists. The other way round, many
// guesses at the same moment would all get through.
async function askCode(env, code, request){
  const object = n => env.CODES.get(env.CODES.idFromName(n));
  const tries = object('ip:' + connectionOf(request.headers.get('CF-Connecting-IP')));   // ':' can't be in a code
  if (!await tries.take(NEW_CODES)) return json({why: 'too-many'}, 429);
  const res = await object(code).fetch(request);
  if (res.headers.get('x-known')) await tries.giveBack();
  return res;
}

export class Table extends DurableObject {
  constructor(ctx, env){
    super(ctx, env);
    // Phones send 'ping' to keep the connection open; answered without waking the table.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.table = (await ctx.storage.get('table')) || emptyTable();
      this.push = (await ctx.storage.get('push')) || {};   // phone id → push address, never in the game data
      // Until 24.12.2026 the addresses were kept by seat: they belong to the phone sitting there.
      if (SEATS.some(s => this.push[s])){
        for (const s of SEATS){
          if (this.push[s] && this.seatId(s)) this.push[this.seatId(s)] = this.push[s];
          delete this.push[s];
        }
        await ctx.storage.put('push', this.push);
      }
      this.sent = (await ctx.storage.get('sent')) || {};   // phone id → its last notifications {tag, at}
      this.kept = (await ctx.storage.get('kept')) || [];   // copies from before «Plätze freigeben» {at, data}
      this.name = (await ctx.storage.get('name')) || '';   // the room, for the link in a notification
    });
  }
  async fetch(request){
    if (!this.name){
      this.name = new URL(request.url).pathname.split('/')[2] || '';
      await this.ctx.storage.put('name', this.name);
    }
    if (request.headers.get('Upgrade') === 'websocket'){
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      const id = (new URL(request.url).searchParams.get('id') || '').slice(0, 200);
      server.serializeAttachment({id, visible: true, at: Date.now()});
      server.send(JSON.stringify(this.stateMessage()));
      this.broadcastHere();
      return new Response(null, {status: 101, webSocket: client});
    }
    if (request.method === 'GET'){
      const url = new URL(request.url);
      if (url.pathname.endsWith('/push')) return json({sent: this.sentTo(url.searchParams.get('id'))});
      if (/\/(results|restore)$/.test(url.pathname)) return new Response('Not found', {status: 404});
      return json({rev: this.table.rev, data: this.table.data});
    }
    if (request.method === 'POST' && request.url.endsWith('/results')){
      const body = await request.json().catch(() => null);
      const {table, changed} = addResults(this.table, body && body.results, body && body.past);
      if (changed < 0) return json({changed}, 404);
      if (table) await this.save(table);
      return json({changed});
    }
    if (request.method === 'POST' && request.url.endsWith('/restore')) return json(await this.restore(await request.json().catch(() => null)));
    if (request.method === 'POST' && request.url.endsWith('/push')) return json(await this.setPush(await request.json().catch(() => null)));
    return new Response('Not found', {status: 404});
  }
  async webSocketMessage(ws, text){
    // The app says when it goes to the background and comes back.
    // While it is in front it repeats 'visible' every 25 s, so the partner's green dot stays on.
    if (text === 'visible' || text === 'hidden'){
      ws.serializeAttachment({...ws.deserializeAttachment(), visible: text === 'visible', at: Date.now()});
      this.broadcastHere();
      return;
    }
    const m = parseMessage(typeof text === 'string' ? text : '');
    if (!m) return ws.send(JSON.stringify({t: 'nack', why: 'bad-message'}));
    const before = this.table.data;
    const from = (ws.deserializeAttachment() || {}).id;
    const {table, reply} = applyMessage(this.table, m, from);
    if (table){ await this.keepCopy(before, table.data); await this.save(table); }
    ws.send(JSON.stringify(reply));
    if (!table) return;
    const moved = SEATS.filter(s => (before && before.seats[s] && before.seats[s].id) !== this.seatId(s));
    if (moved.length){ this.broadcastHere(); await this.seatsChanged(moved); }
    // The reminder first: sending takes a while, and the next move may be handled in the meantime.
    await this.planReminder(before, table.data);
    await this.notify(before, table.data, from);
  }

  // ---------- «Plätze freigeben» can be taken back for 30 days ----------
  // Written before the empty table, so nothing is lost in between.
  async keepCopy(before, after){
    const kept = keepEmptied(this.kept, before, after, Date.now());
    if (!kept) return;
    this.kept = kept;
    await this.ctx.storage.put('kept', kept);
    await this.schedule([{kind: 'forget', at: Date.now(), due: Date.now() + KEEP_MS}], () => false);
  }
  async restore(body){
    const back = restoreKept(this.table, this.kept, body && body.at, Date.now());
    if (!back) return {ok: false};
    const before = this.table.data;
    await this.save(back.table);   // the copy goes only once the table is stored
    this.kept = back.kept;
    await this.ctx.storage.put('kept', back.kept);
    this.broadcastHere();
    await this.planReminder(before, back.table.data);
    return {ok: true};
  }
  seatId(seat){ const v = this.table.data && this.table.data.seats[seat]; return v ? v.id : undefined; }

  // ---------- who has the app open (the green dot) ----------
  // The last sign of life of a phone's app: a ping, or that it came to the front or went away.
  lastSign(ws){
    const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws);
    return Math.max((ws.deserializeAttachment() || {}).at || 0, pinged ? pinged.getTime() : 0);
  }
  // Per seat: how many milliseconds that stays true without news from the phone.
  hereLeft(except){
    const now = Date.now(), left = {p1: 0, p2: 0};
    for (const ws of this.ctx.getWebSockets()){
      if (ws === except) continue;
      const a = ws.deserializeAttachment() || {};
      if (!a.visible) continue;
      const ms = this.lastSign(ws) + AWAY_AFTER - now;
      for (const seat of SEATS)
        if (this.seatId(seat) && this.seatId(seat) === a.id) left[seat] = Math.max(left[seat], ms, 0);
    }
    return left;
  }
  broadcastHere(except){
    const msg = JSON.stringify({t: 'here', left: this.hereLeft(except)});
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) try { ws.send(msg); } catch {}
  }

  // ---------- push notifications ----------
  // An address belongs to a phone, not to a seat: whoever sits down next must not cause messages
  // on the phone of the person before. Only a phone sitting at the table can switch them on.
  async setPush(body){
    const {seat, id, sub, test} = body || {};
    if (sub === null && typeof id === 'string'){   // off: also after the seat is gone
      delete this.push[id];
      await this.ctx.storage.put('push', this.push);
      return {ok: true};
    }
    if (!SEATS.includes(seat) || !id || this.seatId(seat) !== id) return {ok: false, why: 'not-your-seat'};
    const s = subscription(sub);
    if (!s) return {ok: false, why: 'bad-subscription'};
    this.push[id] = s;
    await this.ctx.storage.put('push', this.push);
    if (!test) return {ok: true};
    const res = await this.send(seat, testMessage(this.room(), this.env.APP_URL));
    return {ok: !!res && res.ok, status: res && res.status};
  }
  sentTo(id){ return (Object.hasOwn(this.sent, id || '') ? this.sent[id] : []).filter(x => Date.now() - x.at < SENT_KEEP); }
  async noteSent(id, tag){
    const keep = Object.entries(this.sent).filter(([k]) => this.push[k]);   // only phones that still get any
    this.sent = {...Object.fromEntries(keep), [id]: addSent(this.sent[id], tag, Date.now())};
    await this.ctx.storage.put('sent', this.sent);
  }
  // The push address of the phone sitting there now.
  address(seat){ return this.push[this.seatId(seat)]; }
  // Someone left or sat down. What was held back for the person before is dropped. The address of a
  // phone without a seat stays while a seat is free, as after «Plätze freigeben» the same people
  // usually sit down again; once both seats are taken it goes.
  async seatsChanged(seats){
    await this.schedule([], p => seats.includes(p.seat));
    const here = SEATS.map(s => this.seatId(s));
    const gone = here.every(Boolean) ? Object.keys(this.push).filter(id => !here.includes(id)) : [];
    if (!gone.length) return;
    for (const id of gone) delete this.push[id];
    await this.ctx.storage.put('push', this.push);
  }
  looking(seat){
    const id = this.seatId(seat);
    const now = Date.now();
    return this.ctx.getWebSockets().some(ws => {
      const a = ws.deserializeAttachment() || {};
      return a.id === id && a.visible && now - this.lastSign(ws) < AWAY_AFTER;
    });
  }
  async notify(before, after, from){
    const at = Date.now(), all = pushMessages(before, after, this.room(), this.env.APP_URL, from).filter(m => this.address(m.seat));
    const later = all.filter(m => this.looking(m.seat)), now = all.filter(m => !later.includes(m));
    // What is still held back goes when something newer takes its place on that phone (the same tag),
    // and when that person has just moved: then they have seen it.
    await this.schedule(later.map(l => ({...l, at, due: at + RECHECK_AFTER})), p => !!p.message
      && ((!!from && this.seatId(p.seat) === from) || all.some(m => m.seat === p.seat && m.message.tag === p.message.tag)));
    for (const {seat, message} of now) await this.send(seat, message);
  }
  // A new turn gets one reminder, the old turn's reminder goes.
  async planReminder(before, after){
    const key = turnKey(after);
    if (key === turnKey(before)) return;
    const now = Date.now();
    const add = key && this.address(after.turn) ? [{kind: 'remind', seat: after.turn, key, at: now, due: daytime(now + remindAfter(this.env))}] : [];
    await this.schedule(add, p => p.kind === 'remind');
  }
  // Things to do later (held-back notifications, reminders), all on the table's one alarm.
  async schedule(add, drop){
    const had = (await this.ctx.storage.get('later')) || [], all = had.filter(p => !drop(p)).concat(add);
    if (!add.length && all.length === had.length) return;
    await this.ctx.storage.put('later', all);
    if (!all.length) return;
    const next = Math.min(...all.map(due)), cur = await this.ctx.storage.getAlarm();
    if (!cur || cur > next) await this.ctx.storage.setAlarm(next);
  }
  // Was this phone's app still running after `t`? Then it showed the change on screen.
  sawSince(seat, t){
    const id = this.seatId(seat);
    return this.ctx.getWebSockets().some(ws => (ws.deserializeAttachment() || {}).id === id && this.lastSign(ws) > t + SEEN_AFTER);
  }
  // An app is closed: what it still showed must not arrive as a notification afterwards. Once the
  // connection is gone, sawSince can't tell any more.
  async closed(ws){
    this.broadcastHere(ws);
    const {id} = ws.deserializeAttachment() || {}, sign = this.lastSign(ws);
    if (id) await this.schedule([], p => !!p.message && this.seatId(p.seat) === id && sign > p.at + SEEN_AFTER);
  }
  async alarm(){
    const now = Date.now(), done = new Set();
    for (const p of (await this.ctx.storage.get('later')) || []){
      if (now < due(p) - 1000) continue;
      done.add(JSON.stringify(p));
      const st = this.table.data;   // a move may come in while something is being sent
      if (p.kind === 'forget'){
        this.kept = stillKept(this.kept, now + 1000);   // the alarm may come a moment early
        await this.ctx.storage.put('kept', this.kept);
      } else if (p.kind === 'remind'){
        if (turnKey(st) === p.key && !this.looking(p.seat)) await this.send(p.seat, reminderMessage(st, p.seat, p.at, now, this.room(), this.env.APP_URL));
      } else if (!this.sawSince(p.seat, p.at) && !this.looking(p.seat) && stillDue(p.kind, p.seat, st)) await this.send(p.seat, p.message);
    }
    // Read again: whatever was planned during the sending must stay.
    const keep = ((await this.ctx.storage.get('later')) || []).filter(p => !done.has(JSON.stringify(p)));
    await this.ctx.storage.put('later', keep);
    if (keep.length) await this.ctx.storage.setAlarm(Math.min(...keep.map(due)));
  }
  async send(seat, message){
    const id = this.seatId(seat), sub = this.push[id];
    if (!sub) return null;
    console.log(`push ${this.room()} ${seat}: ${message.title}`);   // visible with `wrangler tail`
    if (!this.env.VAPID_PRIVATE_JWK) return null;
    try {
      const res = await sendPush(this.env, sub, forPhone(message, sub));
      if (res.ok && !message.tag.startsWith('yatzy-test-')) await this.noteSent(id, message.tag);
      if (!res.ok) console.log(`push ${this.room()} ${seat} failed: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
      // the phone dropped this address (app deleted, notifications switched off), unless it has sent a new one by now
      if ((res.status === 404 || res.status === 410) && this.push[id] === sub){ delete this.push[id]; await this.ctx.storage.put('push', this.push); }
      return res;
    } catch (e) { console.log(`push ${this.room()} ${seat} failed: ${e}`); return null; }
  }
  room(){ return this.name; }
  webSocketClose(ws, code){ try { ws.close(code); } catch {} return this.closed(ws); }
  webSocketError(ws){ return this.closed(ws); }
  stateMessage(){
    const kept = keptInfo(this.kept, this.table.data, Date.now());
    return {t: 'state', rev: this.table.rev, data: this.table.data, ...(kept.length ? {kept} : {})};
  }
  async save(table){
    this.table = table;
    await this.ctx.storage.put('table', table);
    const msg = JSON.stringify(this.stateMessage());
    for (const ws of this.ctx.getWebSockets()) try { ws.send(msg); } catch {}
  }
}

export class Codes extends DurableObject {
  async fetch(request){
    let rooms = (await this.ctx.storage.get('rooms')) || [];
    const known = rooms.length > 0;
    if (request.method === 'POST'){
      const body = await request.json().catch(() => null);
      rooms = mergeCode(rooms, body && body.rooms);
      if (rooms.length) await this.ctx.storage.put('rooms', rooms);
    }
    const res = json({rooms});
    if (known) res.headers.set('x-known', '1');
    return res;
  }
  // As 'ip:…' the same class counts the codes one connection has tried (see askCode). A day after
  // the first one it starts again.
  async take(max){
    const n = (await this.ctx.storage.get('tries')) || 0;
    if (n >= max) return false;
    if (!await this.ctx.storage.getAlarm()) await this.ctx.storage.setAlarm(Date.now() + 24 * 3600000);
    await this.ctx.storage.put('tries', n + 1);
    return true;
  }
  async giveBack(){
    const n = (await this.ctx.storage.get('tries')) || 0;
    if (n) await this.ctx.storage.put('tries', n - 1);
  }
  async alarm(){ await this.ctx.storage.delete('tries'); }
}

// When a planned item is due (items from before reminders only had `at`).
const due = p => p.due || p.at + RECHECK_AFTER;

function json(body, status = 200){
  return new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});
}
const allowed = env => (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
function corsHeaders(request, env){
  const origin = request.headers.get('Origin');
  const h = {'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type', 'Vary': 'Origin'};
  if (origin && allowed(env).includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
