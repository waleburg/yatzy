// Run with: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank, clean, keepLast } from '../game.js';
import { emptyTable, parseMessage, applyMessage, addResults, mergeCode, connectionOf, keepEmptied, keptInfo, restoreKept, KEEP_MS, SEEN_MAX } from '../server/src/logic.js';

// A table both phones sit at, stored once.
function table(){
  const data = blank();
  data.seats.p1 = {id: 'a', nick: 'Anna', emoji: '', react: null, notes: []};
  data.seats.p2 = {id: 'b', nick: 'Ben', emoji: '', react: null, notes: []};
  data.status = 'playing';
  return {rev: 3, data, seen: []};
}
const send = (t, m, from) => applyMessage(t, parseMessage(JSON.stringify(m)), from);

test('only well-formed messages are read', () => {
  assert.equal(parseMessage('nonsense'), null);
  assert.equal(parseMessage(JSON.stringify({t: 'update', patch: {}})), null);            // no id
  assert.equal(parseMessage(JSON.stringify({t: 'set', id: 'x', data: {}})), null);       // no base
  assert.equal(parseMessage(JSON.stringify({t: 'drop', id: 'x'})), null);
  assert.equal(parseMessage('x'.repeat(70000)), null);
  assert.ok(parseMessage(JSON.stringify({t: 'update', id: 'x', patch: {turn: 'p2'}})));
});

test('an update changes single fields, also nested ones', () => {
  const {table: t, reply} = send(table(), {t: 'update', id: 'm1', patch: {turn: 'p2', 'seats.p1.notes': ['Kuss']}});
  assert.deepEqual(reply, {t: 'ack', id: 'm1', rev: 4});
  assert.equal(t.data.turn, 'p2');
  assert.deepEqual(t.data.seats.p1.notes, ['Kuss']);
  assert.equal(t.data.seats.p1.nick, 'Anna');                           // the rest of the seat stays
});

test('stored data is cleaned like a phone would read it', () => {
  const {table: t} = send(table(), {t: 'update', id: 'm1', patch: {rollsLeft: 9, 'scores.p1.yatzy': 51, 'seats.p1.nick': 'x'.repeat(40)}});
  assert.equal(t.data.rollsLeft, 3);
  assert.equal(t.data.scores.p1.yatzy, undefined);
  assert.equal(t.data.seats.p1.nick.length, 16);
});

test('unknown fields are refused', () => {
  for (const patch of [{push: 1}, {'__proto__.x': 1}, {'seats..p1': 1}]){
    const {table: t, reply} = send(table(), {t: 'update', id: 'm1', patch});
    assert.equal(t, null);
    assert.equal(reply.why, 'bad-field');
  }
  assert.equal(send(table(), {t: 'set', id: 'm1', base: 3, data: {...blank(), push: 1}}).reply.why, 'bad-field');
});

test('an update needs an existing table', () => {
  const {table: t, reply} = send(emptyTable(), {t: 'update', id: 'm1', patch: {turn: 'p2'}});
  assert.equal(t, null);
  assert.equal(reply.why, 'not-found');
});

test('a set only wins on the state the phone saw', () => {
  const first = send(emptyTable(), {t: 'set', id: 'm1', base: 0, data: blank()});
  assert.equal(first.table.rev, 1);
  const late = send(first.table, {t: 'set', id: 'm2', base: 0, data: {...blank(), status: 'setup'}});
  assert.equal(late.table, null);
  assert.equal(late.reply.why, 'conflict');
  assert.equal(late.reply.rev, 1);                                        // the phone retries on this
  assert.equal(late.reply.data.status, 'waiting');
});

test('a move sent twice counts once', () => {
  const once = send(table(), {t: 'update', id: 'm1', patch: {rollId: 5}});
  const again = send(once.table, {t: 'update', id: 'm1', patch: {rollId: 6}});
  assert.equal(again.table, null);
  assert.deepEqual(again.reply, {t: 'ack', id: 'm1', rev: 4});
  let t = table();
  for (let i = 0; i < SEEN_MAX + 5; i++) t = send(t, {t: 'update', id: 'k' + i, patch: {rollId: i}}).table;
  assert.equal(t.seen.length, SEEN_MAX);
});

test('paper results join the history once', () => {
  const r = {at: '2026-10-31T20:00:00.000Z', p1: 180, p2: 210, n1: 'Ben', n2: 'Anna', y1: 0, y2: 1};
  const {table: t, changed} = addResults(table(), [r, {bad: true}]);
  assert.equal(changed, 1);
  assert.equal(t.rev, 4);
  assert.deepEqual(t.data.history[0], {at: r.at, p1: 210, p2: 180, n1: 'Anna', n2: 'Ben', y1: 1, y2: 0});   // seats matched by name
  assert.equal(addResults(t, [r]).changed, 0);
  assert.equal(addResults(emptyTable(), [r]).changed, -1);
});

test('a personal code keeps the newest of every list', () => {
  const a = [{id: 'raum-aaaa1111', at: 1}, {id: 'raum-bbbb2222', at: 5}];
  const b = [{id: 'raum-aaaa1111', at: 9}, {id: 'nope', at: 3}];
  assert.deepEqual(mergeCode(a, b), [{id: 'raum-aaaa1111', at: 9}, {id: 'raum-bbbb2222', at: 5}]);
  assert.deepEqual(mergeCode([], null), []);
});

test('a move made offline before a Revanche or undo is refused', () => {
  let t = table();                                                       // rev 3
  t = send(t, {t: 'set', id: 's1', base: 3, data: {...t.data, status: 'over'}}).table;   // rev 4: the partner's Revanche/undo
  const old = send(t, {t: 'update', id: 'm1', base: 3, patch: {rollId: 9}});
  assert.equal(old.table, null);
  assert.equal(old.reply.why, 'stale');
  assert.ok(send(t, {t: 'update', id: 'm2', base: 4, patch: {rollId: 9}}).table, 'a move on the new state is fine');
  assert.ok(send(t, {t: 'update', id: 'm3', patch: {rollId: 9}}).table, 'older apps without base still work');
  const after = send(send(t, {t: 'update', id: 'm4', base: 4, patch: {rollId: 10}}).table, {t: 'update', id: 'm5', base: 4, patch: {rollId: 11}});
  assert.ok(after.table, 'other moves in between do not count as a new state');
});

test('a late last entry keeps games that were added meanwhile', () => {
  const g = (at, p1) => ({at, p1, p2: 200, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0});
  let t = addResults(table(), [g('2026-12-20T10:00:00.000Z', 250)]).table;
  const phone = t.data.history.slice(), base = t.rev;                    // what the phone knew when it lost the connection
  t = addResults(t, [g('2026-12-24T12:00:00.000Z', 270)]).table;         // a game without internet, counted meanwhile
  const late = {t: 'update', id: 'm1', base, patch: {status: 'over', history: [...phone, g('2026-12-24T09:00:00.000Z', 260)]}};
  t = send(t, late).table;
  assert.deepEqual(t.data.history.map(h => h.p1), [250, 260, 270]);
  t = send(t, {...late, id: 'm2'}).table;                                // the same list once more adds nothing
  assert.equal(t.data.history.length, 3);
  t = send(t, {t: 'update', id: 'm3', patch: {history: 'nonsense'}}).table;
  assert.equal(t.data.history.length, 3);
});

test('taking the last entry back still removes its game', () => {
  const g = {at: '2026-12-20T10:00:00.000Z', p1: 250, p2: 200, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0};
  const t = addResults(table(), [g]).table;
  const back = send(t, {t: 'set', id: 'm1', base: t.rev, data: {...t.data, history: []}}).table;
  assert.equal(back.data.history.length, 0);
});

const games = n => Array.from({length: n}, (_, i) => ({at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), p1: 200 + i, p2: 100, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0}));
const wins = t => (t.data.past ? t.data.past.p1.wins : 0) + t.data.history.filter(h => h.p1 > h.p2).length;

test('the server keeps the sums of older games, whatever a phone sends', () => {
  const [g51, g52, g53] = games(53).slice(50);
  let t = table(); t.data.history = games(50); t = {...t, data: {...t.data}};
  const phone = t.data.history.slice();
  t = send(t, {t: 'update', id: 'm1', base: 3, patch: {status: 'over', history: [...phone, g51].slice(-50)}}).table;   // like a page that doesn't know the sums
  assert.equal(wins(t), 51);
  t = addResults(t, [g52]).table;
  assert.equal(wins(t), 52);
  t = send(t, {t: 'update', id: 'm2', base: 3, patch: {history: [...phone.slice(1), g53], past: {n: 999}}}).table;     // an old list with its own idea of the sums
  assert.equal(wins(t), 53);
  assert.equal(t.data.past.n, 3);
  assert.equal(addResults(t, [games(1)[0]]).changed, 0, 'the oldest game is counted already');
});

test('a page from before the sums existed doesn\'t delete them', () => {
  let t = addResults(table(), games(50)).table;
  t = addResults(t, games(51).slice(50)).table;
  const {past, ...old} = t.data;
  const again = send(t, {t: 'set', id: 's1', base: t.rev, data: {...old, status: 'playing'}}).table;                    // its «Revanche»
  assert.equal(wins(again), 51);
  const {past: none, ...empty} = blank();
  assert.equal(send(again, {t: 'set', id: 's2', base: again.rev, data: empty}).table.data.past, null, '«Plätze freigeben» starts from zero');
});

test('an emoji or message sent during a Revanche still arrives, but only from who sits there', () => {
  let t = table();
  t = send(t, {t: 'set', id: 's1', base: 3, data: {...t.data, status: 'playing'}}).table;
  const say = {t: 'update', id: 'e1', base: 3, patch: {'seats.p1.react': {e: '😂', n: 5}}};
  assert.equal(send(t, say, 'a').table.data.seats.p1.react.e, '😂');
  assert.ok(send(t, {...say, patch: {'seats.p1.say': {k: 'text', t: 'Hoi', n: 6}}}, 'a').table);
  assert.equal(send(t, say, 'someone-else').reply.why, 'stale');
  assert.equal(send(t, say).reply.why, 'stale');
  assert.equal(send(t, {...say, patch: {...say.patch, rollId: 9}}, 'a').reply.why, 'stale', 'a move with it stays refused');
  const gone = send(t, {t: 'set', id: 's2', base: t.rev, data: blank()}).table;
  assert.equal(send(gone, {...say, id: 'e2'}, 'a').reply.why, 'stale');
});

test('guesses count per internet connection', () => {
  assert.equal(connectionOf('203.0.113.7'), '203.0.113.7');
  assert.equal(connectionOf('2a02:1210:44:9::1'), connectionOf('2a02:1210:44:9:aaaa:bbbb:cccc:dddd'));
  assert.equal(connectionOf('2a02::1'), '2a02:0:0:0');
  assert.equal(connectionOf(null), 'unknown');
});

test('a backup brings the sums of older games along, once', () => {
  const all = Array.from({length: 60}, (_, i) => ({at: new Date(Date.UTC(2026, 10, 1, 12, i)).toISOString(), p1: 200, p2: 190, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0}));
  const {history, past} = keepLast(all);
  const {table: t, changed} = addResults(table(), history, past);
  assert.deepEqual([changed, t.data.history.length, t.data.past.n], [60, 50, 10]);
  assert.equal(addResults(t, history, past).changed, 0);
  assert.equal(addResults(table(), [], {n: 'x'}).changed, 0);
});

test('an emptied table can be put back for 30 days', () => {
  const full = table(); full.data.history = [{at: '2026-11-01T12:00:00.000Z', p1: 200, p2: 190, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0}];
  full.data.seats.p1.notes = ['Kuss'];
  const empty = send(full, {t: 'set', id: 'm1', base: 3, data: blank()}).table;
  const kept = keepEmptied([], full.data, empty.data, 1000);
  assert.deepEqual(keptInfo(kept, empty.data, 2000), [{at: 1000, until: 1000 + KEEP_MS, names: ['Anna', 'Ben'], games: 1, wins: [1, 0], running: true, notes: true}]);
  assert.deepEqual(keptInfo(kept, full.data, 2000), [], 'someone sits there: nothing to offer');
  assert.deepEqual(keptInfo(kept, empty.data, 1000 + KEEP_MS), [], 'too late');
  const back = restoreKept(empty, kept, 1000, 2000);
  assert.deepEqual([back.table.data.seats.p1.notes, back.table.data.history.length, back.kept], [['Kuss'], 1, []]);
  assert.ok(back.table.rev > empty.rev && back.table.setRev === back.table.rev, 'older moves no longer count');
  assert.equal(restoreKept(full, kept, 1000, 2000), null, 'never over someone sitting there');
  assert.equal(restoreKept(empty, kept, 999, 2000), null);
});

test('only what is worth it is kept, and the last five', () => {
  const alone = clean({seats: {p1: {id: 'a', nick: 'Anna'}}}), full = table().data; full.scores.p1.chance = 20;
  assert.equal(keepEmptied([], alone, blank(), 1), null, 'somebody only sat down');
  assert.equal(keepEmptied([], full, full, 1), null, 'nobody left');
  let kept = [];
  for (let i = 1; i <= 7; i++) kept = keepEmptied(kept, full, blank(), i);
  assert.deepEqual(kept.map(k => k.at), [7, 6, 5, 4, 3]);
});
