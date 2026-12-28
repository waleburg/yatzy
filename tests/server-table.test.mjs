// The table on the server (server/src/index.js) with a stand-in for Cloudflare and for the push
// service: who gets a notification, what happens to moves that come in while one is being sent, and
// how many personal codes one connection can try.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { blank, newRound } from '../game.js';

registerHooks({resolve: (name, ctx, next) => name === 'cloudflare:workers'
  ? {url: 'data:text/javascript,export class DurableObject { constructor(ctx, env){ this.ctx = ctx; this.env = env; } }', shortCircuit: true} : next(name, ctx)});
globalThis.WebSocketRequestResponsePair = class {};
const { Table, Codes, default: worker } = await import('../server/src/index.js');

const b64u = b => Buffer.from(b).toString('base64url');
const ecdh = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, true, ['deriveBits']);
const vapid = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign']);
const env = {APP_URL: 'https://example.test/', VAPID_SUBJECT: 'https://example.test/', VAPID_PUBLIC: 'x',
  VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', vapid.privateKey))};
const p256dh = b64u(await crypto.subtle.exportKey('raw', ecdh.publicKey)), auth = b64u(new Uint8Array(16));
const address = name => ({endpoint: 'https://web.push.apple.com/' + name, keys: {p256dh, auth}});

// The push service: remembers which phone got something. `during` runs while the server waits for the answer.
let sent = [], during = null, answer = 201;
globalThis.fetch = async url => {
  sent.push(String(url).split('/').pop());
  const f = during; during = null;
  if (f) await f();
  return new Response(null, {status: answer});
};
console.log = () => {};

async function start(data, stored = {}){
  const box = new Map(Object.entries({table: {rev: 1, data, seen: []}, name: 'raum-test-1', ...stored}));
  let alarm = null, ready;
  const storage = {get: async k => structuredClone(box.get(k)), put: async (k, v) => { box.set(k, structuredClone(v)); },
    getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }};
  const open = new Set();   // the phones that have the app open
  const ctx = {storage, blockConcurrencyWhile: f => { ready = f(); }, setWebSocketAutoResponse(){}, getWebSockets: () => [...open], getWebSocketAutoResponseTimestamp: () => null};
  const t = new Table(ctx, env);
  await ready;
  sent = []; during = null; answer = 201;
  let n = 0;
  const socket = id => { let a = {id, visible: true, at: Date.now()}; return {send(){}, close(){}, deserializeAttachment: () => a, serializeAttachment: x => { a = x; }}; };
  // a change comes from the phone of the person it belongs to
  const phoneOf = patch => { const v = t.table.data.seats[patch.last ? patch.last.seat : Object.keys(patch)[0].split('.')[1]]; return v ? v.id : ''; };
  return {
    box, storage, alarm: () => t.alarm(),
    update: patch => t.webSocketMessage(socket(phoneOf(patch)), JSON.stringify({t: 'update', id: 'u' + ++n, patch})),
    set: (d, id = '') => t.webSocketMessage(socket(id), JSON.stringify({t: 'set', id: 's' + ++n, base: t.table.rev, data: d})),
    openApp: id => { const ws = socket(id); open.add(ws); return ws; },
    // home screen, and a moment later the iPhone cuts the connection; `asleep`: it froze the app before that could say so
    closeApp: async (ws, asleep) => { if (!asleep) await t.webSocketMessage(ws, 'hidden'); open.delete(ws); await t.webSocketClose(ws, 1006); },
    push: (seat, id, sub, test) => t.setPush({seat, id, sub, test}),
    sentTo: async id => (await (await t.fetch(new Request(`https://x/tables/raum-test-1/push?id=${id}`))).json()).sent,
    restore: async at => (await t.fetch(new Request('https://x/tables/raum-test-1/restore', {method: 'POST', body: JSON.stringify({at})}))).json(),
    data: () => t.table.data
  };
}
const seat = (id, nick) => ({id, nick, emoji: '', react: null, notes: []});
const game = (a, b, turn = 'p2') => ({...blank(), seats: {p1: a && seat(a, 'Anna'), p2: b && seat(b, 'Ben')}, status: a && b ? 'playing' : 'waiting', turn});
const entry = (by, cat, pts) => ({turn: by === 'p1' ? 'p2' : 'p1', last: {seat: by, cat, pts}, [`scores.${by}.${cat}`]: pts});

test('whoever sat there before gets no more notifications', async () => {
  const t = await start(game('old', 'b'));
  await t.push('p1', 'old', address('old'));
  await t.update(entry('p2', 'chance', 20));
  assert.deepEqual(sent, ['old']);
  await t.set(blank());                                  // «Plätze freigeben»
  await t.set(game('new', 'b'));
  sent = [];
  await t.update(entry('p2', 'chance', 20));
  await t.update({'seats.p2.say': {k: 'text', t: 'nur für dich', n: 5}});
  assert.deepEqual(sent, [], 'neither the turn nor a private message');
  await t.push('p1', 'new', address('new'));
  await t.update({'seats.p2.say': {k: 'text', t: 'nur für dich', n: 6}});
  assert.deepEqual(sent, ['new']);
  assert.ok(!JSON.stringify(t.box.get('push')).includes('/old'), 'the old address is forgotten');
});

test('the same people sitting down again keep their notifications, also on the other seat', async () => {
  const t = await start(game('a', 'b'));
  await t.push('p1', 'a', address('a'));
  await t.push('p2', 'b', address('b'));
  await t.set(blank());
  await t.set(game('b', null));
  await t.set(game('b', 'a', 'p1'));
  sent = [];
  await t.update(entry('p1', 'chance', 20));             // b wrote something, a is next
  assert.deepEqual(sent, ['a']);
});

test('only a phone at the table can switch notifications on, but any phone its own off', async () => {
  const t = await start(game('a', 'b'));
  assert.equal((await t.push('p1', 'stranger', address('x'))).ok, false);
  assert.equal((await t.push('p3', undefined, address('x'))).ok, false);
  assert.equal((await t.push('p1', 'a', address('a'))).ok, true);
  await t.set(blank());
  assert.equal((await t.push('p1', 'a', null)).ok, true);
  assert.deepEqual(t.box.get('push'), {});
});

test('addresses stored by seat move to the phone sitting there', async () => {
  const old = name => ({endpoint: 'https://web.push.apple.com/' + name, p256dh, auth});
  const t = await start(game('a', null), {push: {p1: old('a'), p2: old('gone')}});
  assert.deepEqual(Object.keys(t.box.get('push')), ['a']);
  await t.set(game('a', 'b'));
  sent = [];
  await t.update(entry('p2', 'chance', 20));
  assert.deepEqual(sent, ['a']);
});

test('a refused address goes, but not a new one sent in the meantime', async () => {
  const t = await start(game('a', 'b'));
  await t.push('p1', 'a', address('a'));
  answer = 410; during = () => t.push('p1', 'a', address('a2'));
  await t.update(entry('p2', 'chance', 20));
  assert.ok(t.box.get('push').a.endpoint.endsWith('/a2'));
  await t.update({'seats.p2.react': {e: '😂', n: 7}});
  assert.deepEqual(t.box.get('push'), {});
});

test('the table remembers what it sent to which phone, so the app can find the tapped one', async () => {
  const t = await start(game('a', 'b'));
  await t.push('p1', 'a', address('a'), true);
  assert.deepEqual(await t.sentTo('a'), [], 'not the test message');
  await t.update(entry('p2', 'chance', 20));
  const [first] = await t.sentTo('a');
  assert.equal(first.tag, 'yatzy-raum-test-1');
  assert.ok(Math.abs(Date.now() - first.at) < 5000);
  assert.deepEqual(await t.sentTo('b'), []);
  for (const strange of ['', 'constructor', '__proto__']) assert.deepEqual(await t.sentTo(strange), []);
  answer = 500;
  await t.update(entry('p1', 'ones', 1)); await t.update(entry('p2', 'ones', 2));
  assert.equal((await t.sentTo('a')).length, 1, 'only what the push service took');
  t.box.get('sent').a[0].at -= 25 * 3600000;
  const later = await start(t.data(), {push: t.box.get('push'), sent: t.box.get('sent')});
  assert.deepEqual(await later.sentTo('a'), [], 'a day later it is forgotten');
});

test('a reminder planned while another message is being sent stays', async () => {
  const t = await start(game('a', 'b', 'p1'));
  await t.push('p1', 'a', address('a'));
  await t.push('p2', 'b', address('b'));
  await t.storage.put('later', [{kind: 'react', seat: 'p1', message: {title: 'x', body: 'y', tag: 'yatzy-react-raum-test-1', url: 'https://example.test/#raum-test-1'}, at: Date.now() - 80000, due: Date.now() - 5000}]);
  during = () => t.update(entry('p1', 'chance', 20));    // a writes something while Apple's server is still busy
  await t.alarm();
  assert.deepEqual(t.box.get('later').map(p => p.kind + ' ' + p.seat), ['remind p2']);
  assert.ok(await t.storage.getAlarm() > Date.now());
  assert.deepEqual(sent, ['a', 'b']);
});

test('an entry taken back at once leaves the reminder for the right person', async () => {
  const t = await start(game('a', 'b', 'p1'));
  await t.push('p1', 'a', address('a'));
  await t.push('p2', 'b', address('b'));
  const before = structuredClone(t.data());
  during = () => t.set(before);                          // «Rückgängig» while the message about the entry is on its way
  await t.update(entry('p1', 'chance', 20));
  assert.deepEqual(t.box.get('later').filter(p => p.kind === 'remind').map(p => p.seat), ['p1']);
});

// ---------- what arrives after the app is closed ----------
// Both have the app open. The clock is ours: t.after(ms) lets time pass and does what is due by then.
async function both(run, data = game('a', 'b')){
  const t = await start(data), real = Date.now;
  let ms = 0;
  Date.now = () => real() + ms;
  t.after = async x => { ms += x; const at = await t.storage.getAlarm(); if (at && at <= Date.now()) await t.alarm(); };
  try {
    await t.push('p1', 'a', address('a')); await t.push('p2', 'b', address('b'));
    await run(t, t.openApp('a'), t.openApp('b'));
  } finally { Date.now = real; }
}
const rematch = t => { const s = structuredClone(t.data()); newRound(s, false); return s; };

test('who asks for a Revanche and closes the app hears nothing about it', async () => {
  for (const [starter, begins] of [['p1', 'p2'], ['p2', 'p1']]) await both(async (t, a, b) => {
    await t.closeApp(b);
    await t.set(rematch(t), 'a');
    assert.equal(t.data().turn, begins);
    assert.deepEqual(sent, ['b']);
    await t.after(3000); await t.closeApp(a);
    await t.after(80000);
    assert.deepEqual(sent, ['b']);
  }, {...game('a', 'b'), status: 'over', starter});
});

test('what the app still showed does not arrive again after closing it', async () => {
  await both(async (t, a) => {
    await t.update(entry('p2', 'chance', 20));
    await t.after(5000); await t.closeApp(a);
    await t.after(80000);
    assert.deepEqual(sent, []);
  });
});

test('who may have missed it still gets it: closed at that very moment, or an app that froze', async () => {
  for (const asleep of [false, true]) await both(async (t, a) => {
    await t.update(entry('p2', 'chance', 20));
    await t.after(asleep ? 5000 : 500); await t.closeApp(a, asleep);
    assert.deepEqual(sent, []);
    await t.after(80000);
    assert.deepEqual(sent, ['a']);
  });
});

test('an older message held back does not replace a newer one', async () => {
  await both(async (t, a) => {
    await t.set(rematch(t), 'b');                        // b asks for a Revanche and begins
    await t.after(500); await t.closeApp(a);
    await t.after(20000);
    await t.update(entry('p2', 'chance', 20));
    assert.deepEqual(sent, ['a'], 'your turn');
    await t.after(80000);
    assert.deepEqual(sent, ['a']);
  }, {...game('a', 'b'), status: 'over', starter: 'p1'});
});

// ---------- personal codes ----------
function codes(){
  const objects = new Map();
  const get = name => {
    if (!objects.has(name)){
      const box = new Map(); let alarm = null;
      const storage = {get: async k => structuredClone(box.get(k)), put: async (k, v) => { box.set(k, structuredClone(v)); }, delete: async k => box.delete(k), getAlarm: async () => alarm, setAlarm: async t => { alarm = t; }};
      // like Cloudflare: nobody else gets in while one call waits for the storage
      const o = new Codes({storage}, {}); let last = Promise.resolve();
      objects.set(name, Object.fromEntries(['fetch', 'take', 'giveBack', 'alarm'].map(m => [m, (...a) => last = last.then(() => o[m](...a))])));
    }
    return objects.get(name);
  };
  const env = {CODES: {idFromName: n => n, get}, ALLOWED_ORIGINS: 'https://a.test'};
  const ask = (code, ip, rooms) => worker.fetch(new Request('https://s.test/codes/' + code, {method: rooms ? 'POST' : 'GET', headers: {'CF-Connecting-IP': ip, Origin: 'https://a.test'}, body: rooms && JSON.stringify({rooms})}), env);
  return {ask, get};
}
const mine = [{id: 'raum-aaaa1111', at: 1}];

test('nobody can try out many codes, not even all at once', async () => {
  const {ask, get} = codes();
  assert.equal((await ask('tiger-lampe-47', '1.1.1.1', mine)).status, 200);
  const all = await Promise.all(Array.from({length: 40}, (_, i) => ask('tiger-lampe-' + (100 + i), '2.2.2.2')));
  assert.equal(all.filter(r => r.status === 200).length, 10);
  const blocked = await ask('tiger-lampe-47', '2.2.2.2');
  assert.equal(blocked.status, 429, 'now also the right one');
  assert.equal(blocked.headers.get('access-control-allow-origin'), 'https://a.test', 'the app can read the answer');
  assert.equal((await ask('tiger-lampe-47', '1.1.1.1')).status, 200, 'others are not affected');
  await get('ip:2.2.2.2').alarm();                       // a day later
  assert.deepEqual((await (await ask('tiger-lampe-47', '2.2.2.2')).json()).rooms, mine);
});

test('an own code can be used as often as needed', async () => {
  const {ask} = codes();
  for (let i = 0; i < 50; i++) assert.equal((await ask('tiger-lampe-47', '1.1.1.1', mine)).status, 200);
});

test('«Plätze freigeben» can be taken back, and after 30 days it is gone for good', async () => {
  const before = {...game('a', 'b'), history: [{at: '2026-11-01T12:00:00.000Z', p1: 200, p2: 190, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0}]};
  const t = await start(before);
  await t.set(blank());
  assert.equal(t.box.get('kept').length, 1);
  const {at} = t.box.get('kept')[0];
  assert.deepEqual(await t.restore(at), {ok: true});
  assert.equal(t.data().seats.p2.nick, 'Ben');
  assert.equal(t.data().history.length, 1);
  assert.deepEqual(await t.restore(at), {ok: false}, 'only once');
  await t.set(blank());
  const real = Date.now;
  try { Date.now = () => real() + 30 * 24 * 3600000 + 1000; await t.alarm(); } finally { Date.now = real; }
  assert.deepEqual(t.box.get('kept'), []);
});
