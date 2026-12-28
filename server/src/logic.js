// Yatzy zu zweit: what the server does with a table, without any Cloudflare code, so
// tests/server.test.mjs can check it with `node --test`. The rules come from the same
// game.js the page uses, and every stored state goes through clean(), like a phone reading it.

import { clean, mergeResults, mergeRooms, applyPatch, totals, filled, nameOf, other, startedOver, CATS, SEATS, REACTIONS, SAYINGS, FIELDS, ROOM_RE, computeStats, keepLast, isPast, takesPast } from '../../game.js';

export { ROOM_RE };
export const MAX_BYTES = 64000;
// Ids of the last moves, so a move a phone sends again after a lost connection counts once.
export const SEEN_MAX = 100;

// A table as stored: {rev, data, seen}. rev counts every change, data is null until created.
export const emptyTable = () => ({rev: 0, data: null, seen: []});

// One message from a phone: {t:'update', id, base, patch} or {t:'set', id, base, data}.
export function parseMessage(text){
  if (typeof text !== 'string' || text.length > MAX_BYTES) return null;
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id || m.id.length > 60) return null;
  if (m.t === 'update' && m.patch && typeof m.patch === 'object' && !Array.isArray(m.patch) && (m.base === undefined || Number.isInteger(m.base))) return m;
  if (m.t === 'set' && Number.isInteger(m.base) && m.data && typeof m.data === 'object') return m;
  return null;
}

// Applies a message to a table. Returns {table, reply}: table is the new table (or null
// if nothing changed), reply goes back to the phone that sent it.
//   update: changes single fields; a key like 'seats.p1.notes' changes a nested field.
//           It fails on a table that doesn't exist yet, and when it was made on a state
//           older than the last `set` (a move made offline before a Revanche, an undo or a
//           new game would otherwise bring the old scores back).
//           Emojis and messages fit any state, as long as the sender (`from`) still sits there.
//   set:    replaces the whole state, but only if nobody changed it since the phone saw
//           revision `base`. Otherwise the phone gets the current state and tries again.
export function applyMessage(table, m, from){
  if (table.seen.includes(m.id)) return {table: null, reply: {t: 'ack', id: m.id, rev: table.rev}};
  let next;
  if (m.t === 'update'){
    if (!table.data) return {table: null, reply: {t: 'nack', id: m.id, why: 'not-found'}};
    if (m.base !== undefined && m.base < (table.setRev || 0) && !onlyTalk(table, m.patch, from)) return {table: null, reply: {t: 'nack', id: m.id, why: 'stale'}};
    next = structuredClone(table.data);
    if (!applyPatch(next, m.patch)) return {table: null, reply: {t: 'nack', id: m.id, why: 'bad-field'}};
    next.past = table.data.past;   // the sums are the server's: a phone may have an older list of games
    if (m.patch.history) Object.assign(next, joinGames(table.data, m.patch.history));
  } else {
    if (m.base !== table.rev) return {table: null, reply: {t: 'nack', id: m.id, why: 'conflict', rev: table.rev, data: table.data}};
    if (m.data.v !== 1 || Object.keys(m.data).some(k => !FIELDS.includes(k))) return {table: null, reply: {t: 'nack', id: m.id, why: 'bad-field'}};
    next = m.data;
    // A page from before 24.12.2026 doesn't know the sums of the older games: they stay.
    if (!('past' in next) && table.data && Array.isArray(next.history) && next.history.length) next = {...next, past: table.data.past};
  }
  const out = {rev: table.rev + 1, data: clean(next), seen: [...table.seen, m.id].slice(-SEEN_MAX), setRev: table.setRev || 0};
  if (m.t === 'set') out.setRev = out.rev;
  return {table: out, reply: {t: 'ack', id: m.id, rev: out.rev}};
}

const onlyTalk = (table, patch, from) => !!from && Object.keys(patch).every(k => {
  const [, seat] = k.match(/^seats\.(p1|p2)\.(react|say|got)$/) || [];
  return !!seat && !!table.data.seats[seat] && table.data.seats[seat].id === from;
});

// The last entry of a game sends the phone's whole list of games. That list can be older than the
// table's, which got games played without internet in the meantime: so it only adds what is missing.
// (Taking a game back is a `set`, never an update.)
function joinGames({history, past}, sent){
  const known = new Set(history.map(h => h.at));
  const all = history.concat(clean({history: sent}).history.filter(h => !known.has(h.at) && !isPast(past, h)));
  return keepLast(all.sort((x, y) => x.at < y.at ? -1 : x.at > y.at ? 1 : 0), past);
}

// Games finished without internet join the table's history (see syncOutbox in index.html), and so
// do the ones from a file («Sicherung einsetzen»), which can bring the sums of older games (`past`).
// Returns {table, changed}; table is null when the table doesn't exist or nothing changed.
export function addResults(table, results, past){
  if (!table.data || !Array.isArray(results)) return {table: null, changed: table.data ? 0 : -1};
  const safe = clean({history: results, past}), sums = safe.past && takesPast(table.data, safe.past) ? safe.past : null;
  const merged = mergeResults(sums ? {...table.data, past: sums} : table.data, safe.history);
  const changed = merged.changed + (sums ? sums.n : 0);
  if (!changed) return {table: null, changed: 0};
  const data = {...table.data, history: merged.history, past: merged.past, updatedAt: new Date().toISOString()};
  return {table: {...table, rev: table.rev + 1, data}, changed};
}

// ---------- «Plätze freigeben» can be taken back ----------
// When a table is emptied, the server keeps what was there for 30 days: [{at, data}], newest first.
export const KEEP_MS = 30 * 24 * 3600000;
const KEPT_MAX = 5;
const seated = data => !!data && SEATS.some(s => data.seats[s]);
const worthKeeping = d => !!d.history.length || !!d.past || SEATS.some(s => filled(d.scores[s]) || (d.seats[s] && d.seats[s].notes.length));
export const stillKept = (kept, now) => (kept || []).filter(k => now - k.at < KEEP_MS);
// The copies after a change, or null when nothing has to be kept.
export function keepEmptied(kept, before, after, now){
  if (!seated(before) || seated(after) || !worthKeeping(before)) return null;
  return [{at: now, data: before}, ...stillKept(kept, now)].slice(0, KEPT_MAX);
}
// What a phone hears about it: only while nobody sits at the table, and only what it shows.
export function keptInfo(kept, data, now){
  if (seated(data)) return [];
  return stillKept(kept, now).map(({at, data: d}) => {
    const {games, per} = computeStats(d.history, d.past);
    return {at, until: at + KEEP_MS, names: SEATS.map(s => d.seats[s] ? nameOf(s, d) : ''), games, wins: SEATS.map(s => per[s].wins),
      running: d.status === 'playing', notes: SEATS.some(s => d.seats[s] && d.seats[s].notes.length > 0)};
  });
}
// Puts a copy back, unless someone has sat down in the meantime. Returns {table, kept} or null.
export function restoreKept(table, kept, at, now){
  const copy = stillKept(kept, now).find(k => k.at === at);
  if (!copy || seated(table.data)) return null;
  const rev = table.rev + 1;
  return {table: {...table, rev, setRev: rev, data: {...clean(copy.data), updatedAt: new Date(now).toISOString()}}, kept: stillKept(kept, now).filter(k => k !== copy)};
}

// «Meine Tische» under a personal code: the stored list merged with the one a phone sends.
export const mergeCode = (stored, sent) => mergeRooms(stored, sent);

// Who is guessing personal codes: the internet address, for IPv6 the first half, which is one
// connection (a home, a phone) and not one device.
export function connectionOf(ip){
  const [a, b] = String(ip || '').split('::'), parts = t => t ? t.split(':') : [];
  if (!String(ip).includes(':')) return a || 'unknown';
  const head = parts(a), tail = parts(b);
  return [...head, ...Array(b === undefined ? 0 : Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail].slice(0, 4).join(':');
}

// ---------- push notifications ----------
// What to tell whom after a change: the person whose turn it now is, and the other person when a
// game ends, when someone asks for a Revanche or starts over, or sends a reaction or a quick reply.
// Nobody hears about what they did themselves: `from` is the phone the change came from.
const label = (st, seat) => (st.seats[seat] && st.seats[seat].emoji ? st.seats[seat].emoji + ' ' : '') + nameOf(seat, st);
export function pushMessages(prev, next, room, appUrl, from){
  if (!next) return [];
  const base = {tag: 'yatzy-' + room, url: appUrl + '#' + room};
  const out = [];
  for (const seat of SEATS){
    if (!next.seats[seat] || (from && next.seats[seat].id === from)) continue;
    const o = other(seat);
    const wasMine = prev && prev.status === 'playing' && prev.turn === seat;
    // The other person begins a Revanche. The same one as before: the last entry was only taken back.
    if (prev && prev.status === 'over' && next.status === 'playing' && prev.starter !== next.starter){
      const body = next.turn === seat ? `${label(next, o)} will eine Revanche. Du beginnst.` : `${label(next, o)} will eine Revanche und beginnt.`;
      out.push({seat, kind: 'revanche', message: {...base, title: 'Revanche! 🎲', body}});
    } else if (startedOver(prev, next)){
      const body = `${label(next, o)} hat neu begonnen, das angefangene Spiel zählt nicht. ${next.turn === seat ? 'Du beginnst.' : `${nameOf(o, next)} beginnt.`}`;
      out.push({seat, kind: 'again', message: {...base, title: 'Neues Spiel 🎲', body}});
    } else if (next.status === 'playing' && next.turn === seat && !wasMine){
      const L = next.last, cat = L && CATS.find(c => c.k === L.cat);
      const body = L && L.seat === o && cat ? `${label(next, o)} hat ${L.pts} bei ${cat.n} eingetragen.`
        : prev && prev.status !== 'playing' ? `${label(next, o)} ist am Tisch. Das Spiel beginnt mit dir.`
        : `${label(next, o)} wartet auf dich.`;
      out.push({seat, kind: 'turn', message: {...base, title: 'Du bist dran 🎲', body}});
    }
    if (next.status === 'over' && (!prev || prev.status !== 'over')){
      const a = totals(next.scores.p1).total, b = totals(next.scores.p2).total;
      const body = a === b ? `Unentschieden, beide haben ${a} Punkte.`
        : `${label(next, a > b ? 'p1' : 'p2')} gewinnt ${Math.max(a, b)} zu ${Math.min(a, b)}.`;
      out.push({seat, kind: 'over', message: {...base, title: 'Spiel vorbei 🏆', body}});
    }
    const r = next.seats[o] && next.seats[o].react, was = prev && prev.seats[o] && prev.seats[o].react;
    if (r && (!was || was.n !== r.n)){
      const name = (REACTIONS.find(x => x[0] === r.e) || [])[1] || '';
      out.push({seat, kind: 'react', message: {...base, tag: 'yatzy-react-' + room, title: label(next, o), body: `${r.e} ${name}`.trim()}});
    }
    const q = next.seats[o] && next.seats[o].say, wasQ = prev && prev.seats[o] && prev.seats[o].say;
    const text = q && (q.k === 'text' ? q.t : (SAYINGS.find(x => x[0] === q.k) || [])[1]);
    if (text && (!wasQ || wasQ.n !== q.n))
      out.push({seat, kind: 'say', message: {...base, tag: 'yatzy-say-' + room, title: label(next, o), body: text}});
  }
  return out;
}
// Whether a notification held back earlier (the app seemed open) still fits the table now.
export function stillDue(kind, seat, st){
  if (!st || !st.seats[seat]) return false;
  if (kind === 'turn') return st.status === 'playing' && st.turn === seat;
  if (kind === 'revanche' || kind === 'again') return st.status === 'playing';
  if (kind === 'over') return st.status === 'over';
  return true;
}

// ---------- reminder ----------
// A turn is known by whose it is and how much is filled in: it stays the same turn while
// that person rolls, and changes with every entry, a Revanche or a new game. Not with a game played
// without internet that joins the statistics in the meantime.
export const turnKey = st => st && st.status === 'playing'
  ? `${st.turn}:${filled(st.scores.p1) + filled(st.scores.p2)}:${st.starter}` : '';
// No reminders at night: a time between 22:00 and 08:00 in Switzerland moves to the morning.
const zurichHour = t => Number(new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Zurich', hour: 'numeric', hourCycle: 'h23'}).format(t));
export function daytime(ms){
  let t = ms;
  while (zurichHour(t) >= 22 || zurichHour(t) < 8) t += 15 * 60000;
  return t;
}
export function reminderMessage(st, seat, since, now, room, appUrl){
  const h = Math.max(1, Math.round((now - since) / 3600000));
  return {tag: 'yatzy-' + room, url: appUrl + '#' + room, title: 'Du bist noch dran 🎲',
    body: `${label(st, other(seat))} wartet seit ${h} ${h === 1 ? 'Stunde' : 'Stunden'} auf deinen Zug.`};
}

// What is sent to one phone. Apple's devices also get it in the declarative form (iOS 18.4+): the
// phone then shows it and opens the address by itself. An iPhone often doesn't tell the web app
// about a tap, when it was opened from its icon (bugs.webkit.org/268797). Everything else, and
// older iPhones, read the plain fields in sw.js. A field iOS doesn't accept would make the whole
// declarative part invalid, so it holds only what is needed.
export function forPhone(message, sub){
  if (!new URL(sub.endpoint).hostname.endsWith('.push.apple.com')) return message;
  const {title, body, tag, url} = message;
  return {...message, web_push: 8030, ...(sub.ios ? {app_badge: '1'} : {}),   // the red badge; not on a Mac, where it made Safari crash (bugs.webkit.org/296773)
    notification: {title, body, tag, lang: 'de', navigate: url.replace('#', '?n=1#')}};
}
// What was sent to a phone in the last day, so the app can find out which one was tapped.
export const SENT_KEEP = 24 * 3600000;
export const addSent = (list, tag, at) => [...(list || []).filter(x => at - x.at < SENT_KEEP), {tag, at}].slice(-8);

export const testMessage = (room, appUrl) =>
  ({tag: 'yatzy-test-' + room, url: appUrl + '#' + room, title: 'Test 👍', body: 'So sehen deine Yatzy-Benachrichtigungen aus.'});
