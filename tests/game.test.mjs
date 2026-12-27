// Run with: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYS, score, totals, blank, clean, rollDice, toggleHeld, enterScore,
  undoAllowed, undoEntry, newRound, startedOver, noteParts, pickNote, NOTES_MAX, rematch, beginGame, loveTeam, computeStats,
  boxOptions, markBox, mergeResults, mergeRooms, normCode, takeSeat, editSeat, roomFromLink,
  offlineGame, enterOwn, takeColumn, typeTotal, gameAt, packCode, readCode, filled, keepLast, bonusPlan,
  packStats, readStats, missingGames
} from '../game.js';

// A game in progress: both seats taken, p1's turn, dice already rolled once.
function game({dice = [3, 3, 3, 5, 5], turn = 'p1', rollsLeft = 2} = {}){
  const s = blank();
  s.seats.p1 = {id: 'a', nick: 'Anna', emoji: '', react: null, notes: []};
  s.seats.p2 = {id: 'b', nick: 'Ben', emoji: '', react: null, notes: []};
  Object.assign(s, {status: 'playing', turn, dice, rollsLeft, rollId: 1});
  return s;
}
// Fill every box except the ones listed, so the next entry can end the game.
function fillAllBut(sc, ...open){ for (const k of KEYS) if (!open.includes(k)) sc[k] = 1; }

test('scoring follows the Scandinavian rules', () => {
  const cases = [
    [[1, 2, 3, 4, 5], 'small', 15], [[2, 3, 4, 5, 6], 'large', 20], [[1, 2, 3, 4, 6], 'small', 0],
    [[3, 3, 3, 2, 2], 'house', 13], [[3, 3, 3, 3, 3], 'house', 0],          // a Yatzy is no full house
    [[4, 4, 4, 4, 4], 'yatzy', 50], [[4, 4, 4, 4, 2], 'yatzy', 0],
    [[6, 6, 4, 4, 1], 'twopair', 20], [[6, 6, 6, 6, 1], 'twopair', 0],      // four of a kind is one pair only
    [[6, 6, 6, 6, 1], 'pair', 12], [[5, 5, 2, 2, 1], 'pair', 10],           // the highest pair counts
    [[5, 5, 5, 1, 2], 'three', 15], [[2, 2, 2, 2, 5], 'four', 8],
    [[4, 4, 1, 2, 3], 'fours', 8], [[1, 2, 3, 4, 6], 'sixes', 6], [[1, 2, 3, 4, 6], 'chance', 16]
  ];
  for (const [dice, k, want] of cases) assert.equal(score(k, dice), want, `${k} with ${dice}`);
});

test('the bonus needs 63 points in the upper section', () => {
  const exactly = {ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18};
  assert.deepEqual(totals(exactly), {upper: 63, bonus: 50, total: 113});
  assert.equal(totals({...exactly, ones: 2}).bonus, 0);
  assert.equal(totals({}).total, 0);
});

test('a roll keeps held dice and uses up one roll', () => {
  const s = game({dice: [1, 2, 3, 4, 5]});
  toggleHeld(s, 0); toggleHeld(s, 4);
  assert.deepEqual(s.held, [true, false, false, false, true]);
  rollDice(s, [6, 6, 6, 6, 6]);
  assert.deepEqual(s.dice, [1, 6, 6, 6, 5]);
  assert.equal(s.rollsLeft, 1);
  assert.equal(s.rollId, 2);
});

test('toggling a die twice releases it again', () => {
  const s = game();
  toggleHeld(s, 2); toggleHeld(s, 2);
  assert.deepEqual(s.held, [false, false, false, false, false]);
});

test('the first roll of a turn ignores leftover holds, and the fourth roll is refused', () => {
  const s = game({dice: null, rollsLeft: 3});
  s.held = [true, true, true, true, true];
  rollDice(s, [2, 2, 2, 2, 2]);
  assert.deepEqual(s.dice, [2, 2, 2, 2, 2]);
  assert.deepEqual(s.held, [false, false, false, false, false]);
  rollDice(s, [1, 1, 1, 1, 1]); rollDice(s, [1, 1, 1, 1, 1]);
  assert.equal(rollDice(s, [3, 3, 3, 3, 3]), false);
  assert.equal(s.rollsLeft, 0);
});

test('entering a score hands the turn over and remembers the dice for undo', () => {
  const s = game();
  enterScore(s, 'p1', 'house');
  assert.equal(s.scores.p1.house, 19);
  assert.equal(s.turn, 'p2');
  assert.equal(s.dice, null);
  assert.equal(s.rollsLeft, 3);
  assert.deepEqual(s.last, {seat: 'p1', cat: 'house', pts: 19, dice: [3, 3, 3, 5, 5], held: [false, false, false, false, false], rollsLeft: 2, over: false});
});

test('a box can only be filled once, and only on your own turn', () => {
  const s = game();
  s.scores.p1.house = 0;
  assert.equal(enterScore(s, 'p1', 'house'), false);
  assert.equal(enterScore(s, 'p2', 'chance'), false);
  assert.equal(s.turn, 'p1');
});

test('undo restores the entry until the other person rolls', () => {
  const s = game();
  enterScore(s, 'p1', 'chance');
  assert.equal(undoAllowed(s, 'p2'), false, 'the other player cannot take it back');
  assert.equal(undoAllowed(s, 'p1'), true);
  undoEntry(s, 'p1');
  assert.equal(s.scores.p1.chance, undefined);
  assert.equal(s.turn, 'p1');
  assert.deepEqual(s.dice, [3, 3, 3, 5, 5]);
  assert.equal(s.rollsLeft, 2);

  enterScore(s, 'p1', 'chance');
  rollDice(s, [1, 2, 3, 4, 5]);
  assert.equal(undoAllowed(s, 'p1'), false, 'too late once the other person has rolled');
});

test('every five of a kind counts as a Yatzy, whichever box it goes into', () => {
  const s = game({dice: [6, 6, 6, 6, 6]});
  enterScore(s, 'p1', 'sixes');                                   // a Yatzy written as 30 Sechser
  assert.equal(s.seats.p1.yz, 1);
  assert.equal(undoAllowed(s, 'p1'), true);
  undoEntry(s, 'p1');
  assert.equal(s.seats.p1.yz, 0, 'undo takes it back');
  enterScore(s, 'p1', 'yatzy');
  Object.assign(s, {dice: [2, 2, 2, 2, 2], turn: 'p1', rollsLeft: 1});
  enterScore(s, 'p1', 'twos');                                    // the second Yatzy of the game
  assert.equal(s.seats.p1.yz, 2);

  fillAllBut(s.scores.p1, 'chance');
  fillAllBut(s.scores.p2);
  Object.assign(s, {dice: [4, 4, 4, 4, 4], turn: 'p1'});
  enterScore(s, 'p1', 'chance', '2026-11-01T09:00:00.000Z');      // the third, ends the game
  assert.equal(s.history[0].y1, 3);
  assert.equal(s.history[0].y2, 0);
  assert.equal(clean(s).history[0].y1, 3, 'more than one per game survives the sync');

  newRound(s, false);
  assert.equal(s.seats.p1.yz, 0, 'a new game starts at zero');
});

test('on the paper sheet the 50 in the Yatzy box counts', () => {
  const s = game();
  s.scores.p1 = {}; fillAllBut(s.scores.p1, 'yatzy');
  fillAllBut(s.scores.p2);
  markBox(s, 'p1', 'yatzy', 50, '2026-11-01T09:00:00.000Z');
  assert.equal(s.history[0].y1, 1);
});

test('the last entry of a game ends it, records history and can be undone', () => {
  const s = game({dice: [6, 6, 6, 6, 6], turn: 'p2'});
  fillAllBut(s.scores.p1);
  fillAllBut(s.scores.p2, 'yatzy');
  enterScore(s, 'p2', 'yatzy', '2026-10-30T20:00:00.000Z');
  assert.equal(s.status, 'over');
  assert.equal(s.history.length, 1);
  assert.deepEqual(s.history[0], {at: '2026-10-30T20:00:00.000Z', p1: 15, p2: 64, n1: 'Anna', n2: 'Ben', y1: 0, y2: 1,
    s1: Array(15).fill(1), s2: [...Array(14).fill(1), 50]}, 'with both score sheets, box by box');

  assert.equal(undoAllowed(s, 'p2'), true);
  undoEntry(s, 'p2');
  assert.equal(s.status, 'playing');
  assert.equal(s.history.length, 0);
  assert.equal(s.scores.p2.yatzy, undefined);
});

test('history keeps at most 50 games', () => {
  const s = game({dice: [1, 1, 1, 1, 1], turn: 'p2'});
  s.history = Array.from({length: 50}, (_, i) => ({at: String(i), p1: 100, p2: 100, n1: '', n2: '', y1: 0, y2: 0}));
  fillAllBut(s.scores.p1);
  fillAllBut(s.scores.p2, 'ones');
  enterScore(s, 'p2', 'ones');
  assert.equal(s.history.length, 50);
  assert.equal(s.history[0].at, '1');
});

test('a rematch starts at once, swaps who starts and keeps players and history', () => {
  const s = game();
  s.history = [{at: 'x', p1: 1, p2: 2, n1: '', n2: '', y1: 0, y2: 0}];
  s.status = 'over';
  newRound(s, false);
  assert.equal(s.status, 'playing', 'no name form in between');
  assert.equal(s.starter, 'p2');
  assert.equal(s.turn, 'p2');
  assert.deepEqual(s.scores, {p1: {}, p2: {}});
  assert.equal(s.history.length, 1);
  assert.equal(s.seats.p1.nick, 'Anna');
});

test('a second «Revanche» does not restart the new game', () => {
  const s = game();
  s.status = 'over'; s.starter = 'p1';
  assert.notEqual(rematch(s, false), false);
  assert.equal(s.starter, 'p2');
  rollDice(s, [1, 2, 3, 4, 5]);
  const before = structuredClone(s);
  assert.equal(rematch(s, false), false);
  assert.deepEqual(s, before, 'starter, dice and scores stay as they are');
});

test('one phone: the first game starts with the name form', () => {
  const s = blank();
  s.status = 'setup';
  newRound(s, true);
  assert.equal(s.status, 'setup', 'nobody named yet');
  beginGame(s, {p1: 'Anna', p2: 'Ben'}, {p1: '💚', p2: '🥦'});
  assert.equal(s.status, 'playing');
  assert.equal(s.seats.p2.emoji, '🥦');
  assert.equal(s.seats.p1.id, 'local-p1');
});

test('the game starts by itself when the second person sits down', () => {
  const s = blank();
  assert.equal(takeSeat(s, 'a', 'Anna', '💚'), 'p1');
  assert.equal(s.status, 'waiting');
  assert.equal(takeSeat(s, 'a', 'Anna again'), false, 'one seat per device');
  assert.equal(takeSeat(s, 'b', 'Ben', '🥦'), 'p2');
  assert.equal(s.status, 'playing');
  assert.equal(s.turn, 'p1', 'whoever opened the table begins');
  assert.equal(s.seats.p2.emoji, '🥦', 'the symbol her phone remembers');
  assert.equal(takeSeat(s, 'c', 'Anna'), 'full');

  const cleo = blank();
  takeSeat(cleo, 'e', 'Cleo');
  takeSeat(cleo, 'a', 'Anna', '💚');
  assert.equal(cleo.seats.p1.emoji, '', 'nobody gets 🥦 without choosing it');
  assert.equal(loveTeam(cleo, 'p2'), false, 'so Cleo gets a message, not a love note');
});

test('your own name and symbol can be changed at any time', () => {
  const s = game();
  s.seats.p1.emoji = '💚';
  editSeat(s, 'p2', '  Ben   Otto ', '🥦');
  assert.equal(s.seats.p2.nick, 'Ben Otto');
  assert.equal(s.seats.p2.emoji, '🥦');
  assert.equal(s.seats.p1.emoji, '💚', 'the partner keeps theirs');
  editSeat(s, 'p2', '', '');
  assert.equal(s.seats.p2.nick, 'Ben Otto', 'an empty name keeps the old one');
  assert.equal(s.seats.p2.emoji, '');
  assert.equal(s.seats.p1.emoji, '💚', 'removing yours leaves the partner alone');
  editSeat(s, 'p2', 'Ben', '💚');
  assert.equal(s.seats.p1.emoji, '', 'each symbol only once per table');
  assert.equal(editSeat(blank(), 'p1', 'x', ''), false);
});

test('clean() rejects broken or hostile data', () => {
  const s = clean({
    status: 'hacked', turn: 'p3', dice: [7, 1, 1, 1, 1], held: [1, 0],
    scores: {p1: {ones: 99, twos: 4, fake: 3}},
    seats: {p1: {id: 'a', nick: 'x'.repeat(40), emoji: '🐍', notes: ['  hi  ', '', 42]}, p2: {nick: 'no id'}},
    history: [{p1: 10, p2: 20}, {p1: 'x', p2: 1}],
    last: {seat: 'p1', cat: 'chance', pts: 12, dice: [1, 2], held: [], rollsLeft: 1}
  });
  assert.equal(s.status, 'waiting');
  assert.equal(s.turn, 'p1');
  assert.equal(s.dice, null);
  assert.deepEqual(s.scores.p1, {twos: 4});
  assert.equal(s.seats.p1.nick.length, 16);
  assert.equal(s.seats.p1.emoji, '');
  assert.deepEqual(s.seats.p1.notes, ['hi']);
  assert.equal(s.seats.p2, null);
  assert.deepEqual(s.history, [{at: '', p1: 10, p2: 20, n1: '', n2: '', y1: 0, y2: 0}]);
  assert.deepEqual(s.last, {seat: 'p1', cat: 'chance', pts: 12}, 'no undo data when the saved dice are broken');
  assert.deepEqual(clean(null), blank());
});

test('a message is a love note from 💚 to a 🥦 partner', () => {
  const s = game();
  assert.equal(loveTeam(s, 'p1'), false, 'no symbols');
  s.seats.p1.emoji = '💚'; s.seats.p2.emoji = '🥦';
  assert.equal(loveTeam(s, 'p1'), true);
  assert.equal(loveTeam(s, 'p2'), false, 'never the other way round');
  s.seats.p2.emoji = ''; s.seats.p2.nick = 'Anna 🥦';
  assert.equal(loveTeam(s, 'p1'), true, 'a 🥦 in the name counts too');
  s.seats.p2.nick = 'Anna';
  assert.equal(loveTeam(s, 'p1'), false);
});

test('stats count wins, draws, Yatzys and the current streak', () => {
  const h = (p1, p2, y1 = 0, y2 = 0) => ({at: '', p1, p2, n1: '', n2: '', y1, y2});
  const st = computeStats([h(221, 133), h(207, 254, 0, 1), h(220, 250), h(200, 200)]);
  assert.equal(st.games, 4);
  assert.equal(st.per.p1.wins, 1);
  assert.equal(st.per.p2.wins, 2);
  assert.equal(st.draws, 1);
  assert.equal(st.per.p2.best, 254);
  assert.deepEqual(st.avg, {p1: 212, p2: 209});
  assert.equal(st.per.p2.y, 1);
  assert.deepEqual(st.streak, {seat: null, n: 0}, 'a draw ends the streak');
  assert.deepEqual(computeStats([h(1, 2), h(1, 3)]).streak, {seat: 'p2', n: 2});
  assert.deepEqual(computeStats([]).avg, {p1: 0, p2: 0});
});

test('more statistics: lowest score, longest streak, biggest win, wins per month', () => {
  const h = (at, p1, p2) => ({at, p1, p2, n1: '', n2: '', y1: 0, y2: 0});
  const st = computeStats([h('2026-10-05T18:00:00Z', 200, 150), h('2026-10-06T18:00:00Z', 210, 180),
    h('2026-10-07T18:00:00Z', 190, 250), h('2026-11-01T18:00:00Z', 230, 160)]);
  assert.equal(st.per.p1.low, 190);
  assert.equal(st.per.p2.low, 150);
  assert.equal(st.per.p1.longest, 2);
  assert.equal(st.per.p2.longest, 1);
  assert.equal(st.per.p1.margin, 70);
  assert.equal(st.per.p2.margin, 60);
  assert.deepEqual(st.months, [{month: '2026-11', p1: 1, p2: 0, draws: 0}, {month: '2026-10', p1: 2, p2: 1, draws: 0}]);
});

test('box statistics come from games that kept their score sheet', () => {
  const a = [3, 6, 9, 12, 15, 18, 12, 16, 15, 20, 15, 20, 25, 24, 0];   // upper 63: bonus, one box scratched
  const b = [2, 4, 6, 8, 10, 12, 10, 14, 12, 16, 0, 0, 19, 20, 50];     // upper 42, two scratched
  const g = {at: '2026-11-01T18:00:00Z', p1: 260, p2: 183, n1: 'Anna', n2: 'Ben', y1: 0, y2: 1, s1: a, s2: b};
  const old = {at: '2026-10-01T18:00:00Z', p1: 200, p2: 210, n1: '', n2: '', y1: 0, y2: 0};
  const st = computeStats([old, g]);
  assert.equal(st.sheets, 1);
  assert.equal(st.per.p1.bonus, 1);
  assert.equal(st.per.p2.bonus, 0);
  assert.equal(st.per.p1.zeros, 1);
  assert.equal(st.per.p2.zeros, 2);

  assert.deepEqual(clean({history: [g]}).history[0].s2, b, 'the sheets survive the sync');
  assert.equal(clean({history: [{...g, s1: [1, 2]}]}).history[0].s1, undefined, 'a broken sheet is dropped');
  const room = clean({seats: {p1: {id: 'a', nick: 'Anna'}, p2: {id: 'b', nick: 'Ben'}}});
  const merged = mergeResults(room, [{...g, n1: 'Ben', n2: 'Anna', s1: b, s2: a}]).history[0];
  assert.deepEqual([merged.s1, merged.s2], [a, b], 'a paper game with swapped seats swaps its sheets too');
});

// A paper-sheet game: same seats, but nobody rolls on screen.
function paperGame(){ const s = game({dice: null, rollsLeft: 3}); s.held = [false, false, false, false, false]; return s; }

test('the paper sheet only offers scores five dice can make', () => {
  assert.deepEqual(boxOptions('threes'), [0, 3, 6, 9, 12, 15]);
  assert.deepEqual(boxOptions('twopair'), [0, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
  assert.deepEqual(boxOptions('small'), [0, 15]);
  assert.deepEqual(boxOptions('yatzy'), [0, 50]);
  const house = boxOptions('house');
  assert.equal(house[1], 7, '1-1-1-2-2');
  assert.equal(house[house.length - 1], 28, '6-6-6-5-5');
  assert.ok(!house.includes(5) && !house.includes(30), 'five of a kind is no full house');
  assert.equal(boxOptions('chance').length, 27);
  assert.deepEqual(boxOptions('nope'), []);
});

test('on the paper sheet any box can be written, changed and emptied', () => {
  const s = paperGame();
  markBox(s, 'p2', 'house', 19);
  assert.equal(s.scores.p2.house, 19);
  assert.equal(s.turn, 'p1', 'whoever has fewer boxes filled is next');
  assert.equal(markBox(s, 'p1', 'house', 6), false, 'a full house of 6 is impossible');
  markBox(s, 'p2', 'house', 0);
  assert.equal(s.scores.p2.house, 0);
  markBox(s, 'p2', 'house', null);
  assert.equal(s.scores.p2.house, undefined);
  assert.equal(s.last, null);
  assert.equal(s.turn, 'p1', 'a tie goes to the starter');
});

test('a full paper sheet ends the game, and a correction keeps its time', () => {
  const s = paperGame();
  fillAllBut(s.scores.p1);
  fillAllBut(s.scores.p2, 'yatzy');
  markBox(s, 'p2', 'yatzy', 50, '2026-10-31T20:00:00.000Z');
  assert.equal(s.status, 'over');
  assert.deepEqual(s.history, [{at: '2026-10-31T20:00:00.000Z', p1: 15, p2: 64, n1: 'Anna', n2: 'Ben', y1: 0, y2: 1,
    s1: Array(15).fill(1), s2: [...Array(14).fill(1), 50]}]);

  markBox(s, 'p1', 'chance', 20, '2026-10-31T21:00:00.000Z');
  assert.equal(s.status, 'over', 'changing a value finishes the game again');
  assert.equal(s.history.length, 1);
  assert.equal(s.history[0].at, '2026-10-31T20:00:00.000Z');
  assert.equal(s.history[0].p1, 34);

  markBox(s, 'p1', 'chance', null);
  assert.equal(s.status, 'playing', 'an emptied box reopens it');
  assert.equal(s.history.length, 0);
});

test('paper results merge into the online history by name and time', () => {
  const room = blank();
  room.seats.p1 = {id: 'a', nick: '💚 Anna'};
  room.seats.p2 = {id: 'b', nick: 'Ben'};
  room.history = [{at: '2026-10-30T10:00:00.000Z', p1: 200, p2: 210, n1: 'Anna', n2: 'Ben', y1: 0, y2: 0}];
  // on the paper sheet Ben sat in the first column
  const paper = {at: '2026-10-31T20:00:00.000Z', p1: 250, p2: 190, n1: 'Ben 🥦', n2: 'Anna', y1: 1, y2: 0};
  const a = mergeResults(room, [paper]);
  assert.equal(a.changed, 1);
  assert.deepEqual(a.history[1], {at: paper.at, p1: 190, p2: 250, n1: 'Anna', n2: 'Ben 🥦', y1: 0, y2: 1});

  room.history = a.history;
  assert.equal(mergeResults(room, [paper]).changed, 0, 'sending the same game twice adds nothing');
  const fixed = mergeResults(room, [{...paper, p1: 260}]);
  assert.equal(fixed.changed, 1);
  assert.equal(fixed.history.length, 2, 'a corrected game replaces its entry');
  assert.equal(fixed.history[1].p2, 260);
});

test('table lists from several phones merge, newest first, without junk', () => {
  const phone = [{id: 'raum-aaaaaaaa', at: 100}, {id: 'raum-bbbbbbbb', at: 300}];
  const backup = [{id: 'raum-aaaaaaaa', at: 500}, {id: 'raum-cccccccc', at: 200}, {id: 'Bad Id!', at: 900}, {id: 'raum-dddddddd'}, null];
  assert.deepEqual(mergeRooms(phone, backup), [
    {id: 'raum-aaaaaaaa', at: 500}, {id: 'raum-bbbbbbbb', at: 300}, {id: 'raum-cccccccc', at: 200}
  ]);
  assert.deepEqual(mergeRooms(null, 'x'), []);
  const many = Array.from({length: 60}, (_, i) => ({id: 'raum-' + String(i).padStart(8, '0'), at: i}));
  assert.equal(mergeRooms(many).length, 50);
  assert.equal(mergeRooms(many)[0].at, 59, 'the oldest ones drop out');
});

test('a table taken off the list stays away, until it is opened again', () => {
  const a = 'raum-aaaaaaaa', b = 'raum-bbbbbbbb';
  const gone = mergeRooms([{id: a, at: 20}, {id: b, at: 10}], [{id: a, at: 20, gone: true}]);
  assert.deepEqual(gone, [{id: b, at: 10}, {id: a, at: 20, gone: true}]);
  assert.deepEqual(mergeRooms([{id: a, at: 20}], gone), gone);                                   // another phone still had it
  assert.deepEqual(mergeRooms(gone, [{id: a, at: 21}])[0], {id: a, at: 21});                     // «Rückgängig», or opened later
  const many = Array.from({length: 60}, (_, i) => ({id: 'raum-weg-' + (100 + i), at: 1000 + i, gone: true}));
  assert.ok(mergeRooms(many, [{id: a, at: 1}]).some(r => r.id === a && !r.gone));                // they never push out a real one
});

test('a personal code is cleaned up and must be long enough', () => {
  assert.equal(normCode('  Gelber Hut 31 '), 'gelber-hut-31');
  assert.equal(normCode('Müesli&Gmüeterli'), 'mueesligmueeterli');
  assert.equal(normCode('kurz'), null);
  assert.equal(normCode(''), null);
  assert.equal(normCode('x'.repeat(41)), null);
});

test('a table is found in a pasted link', () => {
  assert.equal(roomFromLink('https://waleburg.github.io/yatzy/#raum-k3x9q2mf'), 'raum-k3x9q2mf');
  assert.equal(roomFromLink('  Spielst du mit? https://waleburg.github.io/yatzy/#RAUM-K3X9Q2MF  '), 'raum-k3x9q2mf', 'with text before it');
  assert.equal(roomFromLink('https://waleburg.github.io/yatzy/#raum-k3x9q2mf Bis gleich!'), 'raum-k3x9q2mf', 'with text after it');
  assert.equal(roomFromLink('raum-k3x9q2mf'), 'raum-k3x9q2mf', 'just the address');
  assert.equal(roomFromLink('https://waleburg.github.io/yatzy/#papier'), null, 'the paper sheet is no table');
  assert.equal(roomFromLink('https://example.com/'), null);
  assert.equal(roomFromLink(''), null);
});

test('an own message and the list of arrived love notes survive the sync', () => {
  const st = clean({seats: {p1: {id: 'a', nick: 'Anna', say: {k: 'text', t: '  Du schaffsch das! ' + 'x'.repeat(100), n: 5}},
    p2: {id: 'b', nick: 'Ben', got: [{t: 'Guet gmacht! Kuss!', n: 9, c: 'house'}, {t: 'Hi', n: 8, c: 'msg'}, {t: '', n: 7}, {t: 'x', n: 6, c: 'bad'},
      {t: 'a', n: 5}, {t: 'b', n: 4}, {t: 'c', n: 3}]}}});
  assert.equal(st.seats.p1.say.k, 'text');
  assert.equal(st.seats.p1.say.t.length, 80, 'at most 80 characters');
  assert.ok(st.seats.p1.say.t.startsWith('Du schaffsch das!'));
  assert.equal(clean({seats: {p1: {id: 'a', say: {k: 'text', t: '   ', n: 1}}}}).seats.p1.say, null, 'an empty message is none');
  assert.deepEqual(st.seats.p2.got.map(g => g.c), ['house', 'msg', '', '', ''], 'five at most, broken ones dropped');
  assert.deepEqual(st.seats.p1.got, []);
});

// ---------- without internet ----------
const TABLE = () => { const t = game(); Object.assign(t.seats.p1, {emoji: '💚', notes: ['Müntschi']}); t.seats.p2.emoji = '🥦'; return t; };
const FULL1 = {ones: 3, twos: 8, threes: 9, fours: 16, fives: 15, sixes: 18, pair: 12, twopair: 18, three: 15, four: 16, small: 15, large: 0, house: 23, chance: 22, yatzy: 0};   // 240
const FULL2 = {ones: 1, twos: 6, threes: 6, fours: 8, fives: 15, sixes: 24, pair: 10, twopair: 20, three: 18, four: 20, small: 15, large: 20, house: 24, chance: 22, yatzy: 50}; // 259
const SEC = 1797000000;

test('an offline game takes the players of the online table along, but not its score', () => {
  const s = offlineGame(TABLE());
  assert.equal(s.status, 'playing');
  assert.deepEqual([s.seats.p1.nick, s.seats.p1.emoji, s.seats.p1.notes, s.seats.p2.nick, s.seats.p2.emoji], ['Anna', '💚', ['Müntschi'], 'Ben', '🥦']);
  assert.notEqual(s.seats.p1.id, 'a', 'the seats are not those of a phone');
  assert.deepEqual([s.dice, s.history, loveTeam(s, 'p1')], [null, [], true]);
  assert.equal(offlineGame(null).status, 'setup');
});

test('on two phones everyone plays their own column without waiting', () => {
  const s = offlineGame(TABLE()); s.turn = 'p1';
  for (const cat of ['chance', 'ones']){
    rollDice(s, [1, 2, 3, 4, 6]);
    assert.notEqual(enterOwn(s, 'p1', cat, gameAt(SEC, 0)), false);
    assert.equal(s.turn, 'p1');
  }
  assert.equal(undoAllowed(s, 'p1'), false, 'not by the usual rule');
  assert.equal(undoAllowed(s, 'p1', true), true);
  undoEntry(s, 'p1', true);
  assert.deepEqual([s.scores.p1, s.dice, s.turn], [{chance: 16}, [1, 2, 3, 4, 6], 'p1']);
  rollDice(s, [1, 1, 1, 1, 1]);
  assert.equal(undoAllowed(s, 'p1', true), false, 'not after rolling again');
});

test('a code carries the game and one column, and nothing impossible gets through', () => {
  const s = offlineGame(TABLE());
  s.scores.p1 = {...FULL1}; delete s.scores.p1.yatzy; s.scores.p2 = {ones: 1, chance: 22}; s.seats.p1.yz = 2;
  const text = packCode(s, {room: 'raum-k3x9q2mf', sec: SEC, n: 3, seat: 'p1'});
  const c = readCode(text);
  assert.deepEqual([c.room, c.sec, c.n, c.seat, c.yz, c.known], ['raum-k3x9q2mf', SEC, 3, 'p1', 2, 2]);
  assert.deepEqual(c.seats, {p1: {nick: 'Anna', emoji: '💚'}, p2: {nick: 'Ben', emoji: '🥦'}});
  assert.deepEqual(c.scores, s.scores.p1);
  assert.equal(readCode(packCode(s, {room: '', sec: SEC, n: 0, seat: 'p2'})).room, '', 'without a table');
  s.seats.p1.nick = 'A|B';
  assert.equal(readCode(packCode(s, {room: '', sec: SEC, n: 0, seat: 'p2'})).seats.p1.nick, 'A B');
  const f = text.split('|');
  const bad = (i, v) => readCode(f.map((x, j) => j === i ? v : x).join('|'));
  assert.equal(bad(9, '7' + f[9].slice(1)), null, '7 is no score for the ones');
  assert.equal(bad(9, f[9] + '-'), null);
  assert.equal(bad(1, 'Bad Room'), null);
  assert.equal(bad(2, 'zz'), null);
  assert.equal(bad(4, '3'), null);
  for (const t of ['', null, 'https://example.com', text + '|x']) assert.equal(readCode(t), null);
});

test('both phones end up with the same result, which counts once', () => {
  const at = gameAt(SEC, 0), phone = {};
  for (const [me, mine] of [['p1', FULL1], ['p2', FULL2]]){
    phone[me] = offlineGame(TABLE()); phone[me].turn = me; phone[me].scores[me] = {...mine};
  }
  phone.p2.seats.p2.yz = 2;
  const code = me => readCode(packCode(phone[me], {room: 'raum-k3x9q2mf', sec: SEC, n: 0, seat: me}));
  takeColumn(phone.p1, 'p2', {chance: 22}, 0, at);
  assert.equal(phone.p1.status, 'playing', 'the other one still plays');
  takeColumn(phone.p1, 'p2', code('p2').scores, code('p2').yz, at);
  assert.equal(phone.p1.status, 'over');
  assert.equal(code('p1').known, 15, 'the other phone learns that its column has arrived');
  takeColumn(phone.p2, 'p1', code('p1').scores, code('p1').yz, at);
  assert.deepEqual(phone.p1.history, phone.p2.history);
  assert.deepEqual([phone.p1.history[0].p1, phone.p1.history[0].p2, phone.p1.history[0].y2, phone.p1.history[0].at], [240, 259, 2, at]);
  const first = mergeResults(TABLE(), phone.p1.history);
  assert.equal(first.changed, 1);
  assert.equal(mergeResults({...TABLE(), history: first.history}, phone.p2.history).changed, 0);
  // an old photo changes nothing, a corrected column replaces the result
  assert.equal(takeColumn(phone.p1, 'p2', {chance: 22}, 0, at), false);
  takeColumn(phone.p1, 'p2', {...FULL2, chance: 21}, 2, at);
  assert.deepEqual([phone.p1.status, phone.p1.history.length, phone.p1.history[0].p2], ['over', 1, 258]);
  // a Revanche gets the same new time on both phones
  assert.equal(gameAt(SEC, 1), new Date((SEC + 1) * 1000).toISOString());
});

test('a typed total counts, but never replaces the score sheets', () => {
  const at = gameAt(SEC, 0), s = offlineGame(TABLE());
  s.turn = 'p1';
  assert.equal(typeTotal(s, 'p2', 259, at), false, 'only once the own column is full');
  s.scores.p1 = {...FULL1}; s.seats.p1.yz = 1;
  for (const x of [-1, 375, 2.5, NaN]) assert.equal(typeTotal(s, 'p2', x, at), false);
  typeTotal(s, 'p2', 259, at);
  assert.deepEqual([s.status, s.history.length, s.history[0].p1, s.history[0].p2, s.history[0].s1], ['over', 1, 240, 259, undefined]);
  // a typo is corrected by typing the total again
  typeTotal(s, 'p2', 295, at);
  assert.deepEqual([s.history.length, s.history[0].p2], [1, 295]);
  assert.equal(typeTotal(s, 'p2', 999, at), false);
  typeTotal(s, 'p2', 259, at);
  const typed = s.history[0], full = {...typed, s1: KEYS.map(k => FULL1[k]), s2: KEYS.map(k => FULL2[k]), y2: 1};
  const room = TABLE();
  room.history = mergeResults(room, [typed]).history;
  room.history = mergeResults(room, [{...typed, y1: 0, y2: 2}]).history;
  assert.deepEqual([room.history.length, room.history[0].y1, room.history[0].y2], [1, 1, 2], 'each phone knows its own Yatzys');
  room.history = mergeResults(room, [full]).history;
  assert.deepEqual(room.history[0], full);
  assert.equal(mergeResults(room, [typed]).changed, 0);
  // the code read later after all
  takeColumn(s, 'p2', FULL2, 1, at);
  assert.deepEqual([s.history.length, s.history[0].s2[14]], [1, 50]);
  assert.equal(typeTotal(s, 'p2', 100, at), false, 'a read column is not typed over');
});

test('taking back the last entry removes this game, not one played without internet after it', () => {
  const s = blank();
  for (const x of ['p1', 'p2']){ s.seats[x] = {id: x, nick: x, yz: 0}; KEYS.forEach(k => { s.scores[x][k] = 0; }); }
  delete s.scores.p2.chance;
  s.status = 'playing'; s.turn = 'p2'; s.dice = [6, 6, 5, 5, 4]; s.rollsLeft = 1;
  enterScore(s, 'p2', 'chance', '2026-12-24T09:00:00.000Z');
  assert.equal(s.status, 'over');
  s.history = mergeResults(s, [{at: '2026-12-24T12:00:00.000Z', p1: 270, p2: 200, n1: 'p1', n2: 'p2', y1: 0, y2: 0}]).history;
  undoEntry(s, 'p2');
  assert.deepEqual(s.history.map(h => h.p1), [270]);
  assert.equal(s.status, 'playing');
});

// 60 finished games, some with score sheets, with draws and streaks across the 50-game limit.
function manyGames(n = 60){
  const sheet = i => KEYS.map((k, j) => (i + j) % 4 ? 5 : 0);
  return Array.from({length: n}, (_, i) => ({at: new Date(Date.UTC(2026, 0, 1 + i * 6, 23, 30)).toISOString(), p1: 150 + i * 7 % 90, p2: i % 11 ? 150 + i * 13 % 90 : 150 + i * 7 % 90,
    n1: 'Anna', n2: 'Ben', y1: i % 3 ? 0 : 1, y2: 0, ...(i % 2 ? {s1: sheet(i), s2: sheet(i + 1)} : {})}));
}

test('games beyond the last 50 stay in every number of the statistics', () => {
  const all = manyGames();
  let list = {history: [], past: null};
  for (const g of all) list = keepLast(list.history.concat(g), list.past);
  assert.equal(list.history.length, 50);
  assert.equal(list.past.n, 10);
  assert.deepEqual(computeStats(list.history, list.past), computeStats(all));
  assert.deepEqual(clean(JSON.parse(JSON.stringify({history: list.history, past: list.past}))).past, list.past, 'the sums survive the sync');
});

test('the 51st game counts, and taking its last entry back loses nothing', () => {
  const s = game({dice: [6, 6, 5, 5, 4], turn: 'p2', rollsLeft: 1});
  s.history = manyGames(50);
  const before = computeStats(s.history).games;
  fillAllBut(s.scores.p1); fillAllBut(s.scores.p2, 'chance');
  enterScore(s, 'p2', 'chance', '2027-01-01T10:00:00.000Z');
  assert.equal(computeStats(s.history, s.past).games, before + 1);
  undoEntry(s, 'p2');
  assert.equal(computeStats(s.history, s.past).games, before);
  enterScore(s, 'p2', 'chance', '2027-01-01T10:01:00.000Z');
  assert.equal(computeStats(s.history, s.past).games, before + 1);
});

test('a game that is part of the sums already is not counted again', () => {
  const all = manyGames(52), {history, past} = keepLast(all);
  const room = {...clean({seats: {p1: {id: 'a', nick: 'Anna'}, p2: {id: 'b', nick: 'Ben'}}}), history, past};
  assert.equal(mergeResults(room, [all[0], all[1], all[30]]).changed, 0);
  const more = mergeResults(room, [{...all[51], at: '2027-03-01T10:00:00.000Z'}]);
  assert.equal(more.changed, 1);
  assert.equal(more.past.n, 3);
});

test('broken sums are dropped, broken parts of them are not believed', () => {
  assert.equal(clean({past: 'x'}).past, null);
  assert.equal(clean({past: {n: -1}}).past, null);
  const p = clean({past: {n: 3, p1: {wins: 2, best: 'x'}, months: {'2026-01': {p1: 1, p2: 1, draws: 1}, nope: {}}, streak: {seat: 'p9', n: 4}}}).past;
  assert.deepEqual([p.n, p.p1.wins, p.p1.best, Object.keys(p.months), p.streak.n], [3, 2, 0, ['2026-01'], 0]);
});

test('a game shortly after midnight counts for the month in Switzerland', () => {
  const h = at => ({at, p1: 2, p2: 1, n1: '', n2: '', y1: 0, y2: 0});
  assert.deepEqual(computeStats([h('2026-10-31T23:30:00.000Z')]).months.map(m => m.month), ['2026-11']);
  assert.deepEqual(computeStats([h('')]).months, []);
});

test('the way to the bonus: ahead, behind, reached or out of reach', () => {
  const plan = (sc, ...x) => { const p = bonusPlan(sc, ...x); return [p.ahead, p.open, p.won, p.lost]; };
  assert.deepEqual(plan({}), [0, 6, false, false]);
  assert.deepEqual(plan({ones: 3, twos: 8, threes: 9, chance: 24}), [2, 3, false, false], 'only the upper boxes count');
  assert.deepEqual(plan({ones: 3, twos: 8, threes: 9}, 'fours', 4), [-6, 2, false, false], 'with the chosen box');
  assert.deepEqual(plan({ones: 3, twos: 8, threes: 9}, 'fours', 0), [-10, 2, false, false], 'a zero counts too');
  assert.deepEqual(plan({ones: 3, twos: 6, threes: 9, fours: 12, fives: 15}, 'sixes', 18), [0, 0, true, false]);
  assert.deepEqual(plan({ones: 0, twos: 0, threes: 0, fours: 8, fives: 25}), [-12, 1, false, false], '30 with sixes is just enough');
  assert.deepEqual(plan({ones: 0, twos: 0, threes: 0, fours: 4, fives: 25}), [-16, 1, false, true]);
  assert.deepEqual(plan({ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 12}), [-6, 0, false, true]);
});

test('an own message says at the start what it is for', () => {
  assert.deepEqual(noteParts('Yatzy: Bravo!'), {kind: 'Yatzy', text: 'Bravo!'});
  assert.deepEqual(noteParts('  full house :  Alles voll. '), {kind: 'Full House', text: 'Alles voll.'}, 'capitals and spaces don\'t matter');
  assert.deepEqual(noteParts('Super gmacht'), {kind: '', text: 'Super gmacht'});
  assert.deepEqual(noteParts('Achtung: Bald gewinne ich'), {kind: '', text: 'Achtung: Bald gewinne ich'}, 'another word is part of the text');
  assert.deepEqual(noteParts('Gut:'), {kind: '', text: 'Gut:'}, 'nothing after it');
});

test('after an entry comes a message that fits it', () => {
  const list = ['Yatzy: Y', 'Gestrichen: G', 'Super: S', 'Gut: T', 'Mittel: M', 'Paar: P', 'Strasse: L', 'Full House: F'];
  const seen = (cat, pts, from = list) => { const all = new Set(); for (let i = 0; i < 400; i++) all.add(pickNote(from, cat, pts)); all.delete(''); return [...all].sort().join(''); };
  assert.equal(seen('yatzy', 50), 'Y');
  assert.equal(seen('yatzy', 0), 'G', 'a scratched Yatzy is no Yatzy');
  assert.equal(seen('small', 15), 'LS');
  assert.equal(seen('house', 28), 'FS');
  assert.equal(seen('pair', 2), 'MP');
  assert.equal(seen('ones', 3), 'T', 'three of a number are the plan');
  assert.equal(seen('sixes', 24), 'S');
  assert.equal(seen('sixes', 24, ['Yatzy: Y']), '', 'nothing fits, nothing comes');
  assert.equal(seen('sixes', 24, []), '');
  assert.equal(seen('sixes', 24, ['A', 'B', 'Yatzy: Y']), 'AB', 'without a word at the start it fits every entry');
  assert.equal(seen('yatzy', 50, ['A', 'Yatzy: Y']), 'AY');
  assert.equal(pickNote(list, 'yatzy', 50, '', () => 0.99), 'Y', 'after a Yatzy always');
  assert.equal(pickNote(['A', 'B'], 'chance', 20, 'A', () => 0), 'B', 'not the same one twice in a row');
});

test('a table keeps up to 60 own messages', () => {
  const notes = Array.from({length: 70}, (_, i) => 'Nr. ' + i);
  assert.equal(clean({seats: {p1: {id: 'a', notes}}}).seats.p1.notes.length, NOTES_MAX);
  assert.equal(NOTES_MAX, 60);
});

test('starting over in the middle of a game is noticed, a Revanche or an undo is not', () => {
  const before = game(); before.scores.p1.chance = 20; before.turn = 'p2';
  const again = structuredClone(before); newRound(again);
  assert.equal(startedOver(before, again), true);
  assert.equal(startedOver(null, again), false);
  assert.equal(startedOver(game(), (() => { const s = game(); newRound(s); return s; })()), false, 'nothing was entered yet');
  const over = structuredClone(before); over.status = 'over';
  const next = structuredClone(over); rematch(next);
  assert.equal(startedOver(over, next), false);
  const missed = structuredClone(next); missed.history = [{at: '2026-12-20T10:00:00.000Z', p1: 1, p2: 2, n1: '', n2: '', y1: 0, y2: 0}];
  assert.equal(startedOver(before, missed), false, 'the phone was away while the game ended and a new one began');
  const undone = structuredClone(before); undone.scores.p1 = {}; undone.turn = 'p1';
  assert.equal(startedOver(before, undone), false);
});

// ---------- the statistics as a file ----------
const pair = (n1, n2, history = [], past = null) => { const s = blank(); s.seats.p1 = {id: 'a', nick: n1, emoji: '', react: null, notes: ['Geheim']}; s.seats.p2 = {id: 'b', nick: n2, emoji: '', react: null, notes: []}; return clean({...s, status: 'over', history, past}); };
const played = (i, p1, p2, n1 = 'Anna', n2 = 'Ben') => ({at: new Date(Date.UTC(2026, 10, 1, 12, i)).toISOString(), p1, p2, n1, n2, y1: 1, y2: 0});
const asFile = st => readStats(JSON.stringify(packStats(st, '2026-12-27T10:00:00.000Z')));

test('a backup holds the games and the names, and nothing private', () => {
  const st = pair('Anna', 'Ben', [played(1, 200, 180), played(2, 150, 210)]), text = JSON.stringify(packStats(st, '2026-12-27T10:00:00.000Z'));
  assert.doesNotMatch(text, /Geheim|raum-|"id"/);
  const f = readStats(text);
  assert.deepEqual([f.names, f.games, f.history], [['Anna', 'Ben'], 2, st.history]);
  for (const bad of ['', 'x', '{}', '[]', 'null', '{"yatzy":"statistik","v":2}', '{"yatzy":"statistik","v":1,"history":[{"p1":9999,"p2":1}]}']) assert.equal(readStats(bad), null);
});

test('only the games that are missing come out of a backup', () => {
  const file = asFile(pair('Anna', 'Ben', [played(1, 200, 180), played(2, 150, 210), played(3, 190, 170)]));
  const m = missingGames(pair('Anna', 'Ben', [played(2, 150, 210), played(4, 100, 101)]), file);
  assert.deepEqual([m.results.map(h => h.p1), m.count, m.match, m.past], [[200, 190], 2, true, null]);
  assert.equal(missingGames(pair('Anna', 'Ben', file.history), file).count, 0);
});

test('a backup fits when the two sit the other way round, and says when other people sit there', () => {
  const file = asFile(pair('Anna', 'Ben', [played(1, 200, 180)]));
  const m = missingGames(pair('Ben', 'Anna'), file);
  assert.equal(m.match, true);
  assert.deepEqual([m.results[0].p1, m.results[0].n1, m.results[0].y2], [180, 'Ben', 1]);
  assert.equal(missingGames(pair('Anna', 'Cleo'), file).match, false);
  const alone = n => { const s = pair(n, 'x'); s.seats.p2 = null; return missingGames(s, file); };          // the other person hasn't sat down yet
  assert.deepEqual([alone('Anna').match, alone('Anna').results[0].p1], [true, 200]);
  assert.deepEqual([alone('Ben').match, alone('Ben').results[0].p1], [true, 180]);
  assert.equal(alone('Dora').match, false);
});

test('the sums of older games come along, but never twice', () => {
  const all = Array.from({length: 60}, (_, i) => played(i, 200 + i % 7, 201)), st = clean({...pair('Anna', 'Ben'), ...keepLast(all)}), file = asFile(st);
  assert.equal(file.games, 60);
  const empty = missingGames(pair('Anna', 'Ben'), file);
  assert.deepEqual([empty.count, empty.past.n, empty.results.length], [60, 10, 50]);
  assert.equal(missingGames(st, file).count, 0);
  assert.equal(missingGames(pair('Anna', 'Ben', [all[3]]), file).past, null);                    // a single game from that time is there
  const turned = missingGames(pair('Ben', 'Anna'), file).past;
  assert.deepEqual([turned.p1.wins, turned.p2.wins], [st.past.p2.wins, st.past.p1.wins]);
});
