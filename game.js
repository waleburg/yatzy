// Yatzy zu zweit: the game rules, without any screen or server code.
// index.html imports this file, and tests/game.test.mjs checks it with `node --test`.

export const CATS = [
  {k:'ones',n:'Einer',up:1},{k:'twos',n:'Zweier',up:2},{k:'threes',n:'Dreier',up:3},
  {k:'fours',n:'Vierer',up:4},{k:'fives',n:'Fünfer',up:5},{k:'sixes',n:'Sechser',up:6},
  {k:'pair',n:'Ein Paar'},{k:'twopair',n:'Zwei Paare'},{k:'three',n:'Dreierpasch'},
  {k:'four',n:'Viererpasch'},{k:'small',n:'Kleine Strasse',hint:'15'},{k:'large',n:'Grosse Strasse',hint:'20'},
  {k:'house',n:'Full House'},{k:'chance',n:'Chance'},{k:'yatzy',n:'Yatzy',hint:'50'}
];
export const KEYS = CATS.map(c => c.k);
// The most each box can hold.
export const BOX_MAX = {ones:5,twos:10,threes:15,fours:20,fives:25,sixes:30,pair:12,twopair:22,three:18,four:24,small:15,large:20,house:28,chance:30,yatzy:50};
export const SEATS = ['p1','p2'];
export const EMOJIS = ['🥦','💚'];
// Three rows of seven, by mood: nice, drama, cheeky. The same for everyone at every table. The server
// drops an emoji it doesn't know, so deploy it before the page when this list grows.
export const REACTIONS = [
  ['😍','Verliebt'], ['😘','Kuss'], ['🤗','Umarmung'], ['👏','Applaus'], ['🎉','Juhui'], ['💪','Du schaffst das'], ['🍀','Viel Glück'],
  ['😂','Lachen'], ['😱','Schockiert'], ['🤯','Unglaublich'], ['😭','Heulen'], ['🥺','Bitte, bitte'], ['👀','Ich schaue zu'], ['🥱','Mach vorwärts'],
  ['😜','Zunge raus'], ['😈','Schadenfreude'], ['🙄','Genervt'], ['😡','Wütend'], ['👎','Buh'], ['💩','Mist'], ['🖕','Stinkefinger']
];
export const REACT_SET = REACTIONS.map(r => r[0]);
// Quick replies, sent like a reaction and also as a notification. An own message is the
// reply {k: 'text', t}, at most MSG_MAX characters.
export const MSG_MAX = 80;
export const SAYINGS = [['minute', 'Gib mer e Minute ⏳'], ['later', 'Spöter hüt 🌙'], ['tomorrow', 'Morn ☀️'], ['now', 'Bi grad da 🎲']];
export const HISTORY_MAX = 50;
// Own messages for the other person, kept on your seat at one table (see pickNote).
export const NOTES_MAX = 60, NOTE_LENGTH = 140;
export const other = s => s === 'p1' ? 'p2' : 'p1';

// ---------- scoring (Scandinavian rules) ----------
export function score(k, dice){
  const c = [0,0,0,0,0,0,0];
  dice.forEach(d => c[d]++);
  const sum = dice.reduce((a,b) => a+b, 0);
  const withAtLeast = n => [6,5,4,3,2,1].filter(v => c[v] >= n);
  switch(k){
    case 'ones': case 'twos': case 'threes': case 'fours': case 'fives': case 'sixes': {
      const v = CATS.find(x => x.k === k).up; return v * c[v];
    }
    case 'pair': { const p = withAtLeast(2); return p.length ? p[0]*2 : 0; }
    case 'twopair': { const p = withAtLeast(2); return p.length >= 2 ? p[0]*2 + p[1]*2 : 0; }
    case 'three': { const p = withAtLeast(3); return p.length ? p[0]*3 : 0; }
    case 'four': { const p = withAtLeast(4); return p.length ? p[0]*4 : 0; }
    case 'small': return [1,2,3,4,5].every(v => c[v] === 1) ? 15 : 0;
    case 'large': return [2,3,4,5,6].every(v => c[v] === 1) ? 20 : 0;
    case 'house': { const t = c.indexOf(3), p = c.indexOf(2); return t > 0 && p > 0 ? sum : 0; }
    case 'chance': return sum;
    case 'yatzy': return c.some(n => n === 5) ? 50 : 0;
  }
  return 0;
}
export function totals(sc){
  const upper = KEYS.slice(0,6).reduce((a,k) => a + (sc[k] ?? 0), 0);
  const bonus = upper >= 63 ? 50 : 0;
  const lower = KEYS.slice(6).reduce((a,k) => a + (sc[k] ?? 0), 0);
  return {upper, bonus, total: upper + bonus + lower};
}
// On the way to the bonus: three of each number make exactly 63, so that is the plan. `cat` and `pts`
// are the box chosen just now, as if it were written already.
export function bonusPlan(scores, cat = null, pts = 0){
  let sum = 0, par = 0, max = 0, open = 0;
  for (const c of CATS) if (c.up){
    const v = c.k === cat ? pts : scores[c.k];
    if (v == null){ open++; max += 5 * c.up; }
    else { sum += v; par += 3 * c.up; }
  }
  return {sum, par, open, ahead: sum - par, won: sum >= 63, lost: sum + max < 63};
}
export const filled = sc => KEYS.filter(k => sc[k] != null).length;

// ---------- state ----------
export function blank(){
  return {v:1, seats:{p1:null,p2:null}, status:'waiting', turn:'p1', starter:'p1',
    dice:null, held:[false,false,false,false,false], rollsLeft:3, rollId:0,
    scores:{p1:{},p2:{}}, last:null, history:[], past:null, updatedAt:''};
}
// Shared data is written by other devices: never trust its shape.
export function clean(raw){
  const s = blank();
  if (!raw || typeof raw !== 'object') return s;
  const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
  const str = (x, n) => typeof x === 'string' ? x.slice(0, n) : '';
  for (const seat of SEATS){
    const v = raw.seats && raw.seats[seat];
    if (v && typeof v.id === 'string' && v.id) s.seats[seat] = {
      id: v.id.slice(0,200),
      nick: str(v.nick, 16),
      emoji: EMOJIS.includes(v.emoji) ? v.emoji : '',
      react: v.react && REACT_SET.includes(v.react.e) && Number.isFinite(v.react.n) ? {e: v.react.e, n: v.react.n} : null,
      say: !v.say || !Number.isFinite(v.say.n) ? null
        : SAYINGS.some(x => x[0] === v.say.k) ? {k: v.say.k, n: v.say.n}
        : v.say.k === 'text' && typeof v.say.t === 'string' && v.say.t.trim() ? {k: 'text', t: v.say.t.trim().slice(0, MSG_MAX), n: v.say.n}
        : null,
      // the love notes (c: the box) and own messages (c: 'msg') that reached this phone, newest first
      got: Array.isArray(v.got) ? v.got.filter(g => g && typeof g.t === 'string' && g.t && Number.isFinite(g.n)).slice(0, 5)
        .map(g => ({t: g.t.slice(0, 140), n: g.n, c: KEYS.includes(g.c) || g.c === 'msg' ? g.c : ''})) : [],
      notes: Array.isArray(v.notes) ? v.notes.filter(t => typeof t === 'string' && t.trim()).slice(0, NOTES_MAX).map(t => t.trim().slice(0, NOTE_LENGTH)) : [],
      yz: int(v.yz, 0, 15) ? v.yz : 0
    };
    const sc = raw.scores && raw.scores[seat];
    if (sc && typeof sc === 'object') for (const k of KEYS) if (int(sc[k], 0, 50)) s.scores[seat][k] = sc[k];
  }
  if (['waiting','setup','playing','over'].includes(raw.status)) s.status = raw.status;
  if (SEATS.includes(raw.turn)) s.turn = raw.turn;
  if (SEATS.includes(raw.starter)) s.starter = raw.starter;
  if (Array.isArray(raw.dice) && raw.dice.length === 5 && raw.dice.every(d => int(d,1,6))) s.dice = raw.dice.slice();
  if (Array.isArray(raw.held) && raw.held.length === 5) s.held = raw.held.map(Boolean);
  if (int(raw.rollsLeft, 0, 3)) s.rollsLeft = raw.rollsLeft;
  if (Number.isFinite(raw.rollId)) s.rollId = raw.rollId;
  if (raw.last && SEATS.includes(raw.last.seat) && KEYS.includes(raw.last.cat) && int(raw.last.pts,0,50)){
    const u = raw.last;
    s.last = {seat: u.seat, cat: u.cat, pts: u.pts};
    // what the dice looked like before the entry, so it can be undone
    if (Array.isArray(u.dice) && u.dice.length === 5 && u.dice.every(d => int(d,1,6)) && Array.isArray(u.held) && u.held.length === 5 && int(u.rollsLeft,0,2))
      Object.assign(s.last, {dice: u.dice.slice(), held: u.held.map(Boolean), rollsLeft: u.rollsLeft, over: !!u.over});
  }
  // a score sheet: 15 boxes in KEYS order, each 0–50 or null (games from before 1.11.2026 have none)
  const sheet = a => Array.isArray(a) && a.length === KEYS.length && a.every(x => x === null || int(x,0,50)) ? a.slice() : null;
  if (Array.isArray(raw.history)) s.history = raw.history.filter(h => h && int(h.p1,0,500) && int(h.p2,0,500)).slice(-HISTORY_MAX)
    .map(h => {
      const e = {at: str(h.at, 40), p1: h.p1, p2: h.p2, n1: str(h.n1, 16), n2: str(h.n2, 16), y1: int(h.y1,0,15) ? h.y1 : 0, y2: int(h.y2,0,15) ? h.y2 : 0};
      const s1 = sheet(h.s1), s2 = sheet(h.s2);
      if (s1 && s2) Object.assign(e, {s1, s2});
      return e;
    });
  s.past = cleanPast(raw.past);
  if (typeof raw.updatedAt === 'string') s.updatedAt = raw.updatedAt.slice(0,40);
  return s;
}
export function resetTurn(s){ s.dice = null; s.held = [false,false,false,false,false]; s.rollsLeft = 3; }
export function nameOf(seat, st){
  const v = st && st.seats[seat];
  return (v && v.nick) || (seat === 'p1' ? 'Spieler 1' : 'Spieler 2');
}

// ---------- moves ----------
// Each move changes the state in place and returns false when it isn't allowed,
// so the same function runs on screen and inside a transaction on the server's state.
export function rollDice(s, fresh){
  if (s.status !== 'playing' || s.rollsLeft <= 0) return false;
  if (!s.dice) s.held = [false,false,false,false,false];
  s.dice = [0,1,2,3,4].map(i => s.dice && s.held[i] ? s.dice[i] : fresh[i]);
  s.rollsLeft -= 1; s.rollId += 1;
}
export function toggleHeld(s, i){
  if (!s.dice) return false;
  s.held[i] = !s.held[i];
}
// Five equal dice count as a Yatzy for the statistics, whichever box they go into.
const fiveOfAKind = d => !!d && d.every(x => x === d[0]);
function countYatzy(s, seat, by){
  const v = s.seats[seat];
  if (v) v.yz = Math.max(0, (v.yz || 0) + by);
}
export function enterScore(s, seat, cat, at = new Date().toISOString()){
  if (!s.dice || s.scores[seat][cat] != null || s.turn !== seat) return false;
  const pts = score(cat, s.dice);
  s.scores[seat][cat] = pts;
  if (fiveOfAKind(s.dice)) countYatzy(s, seat, 1);
  s.last = {seat, cat, pts, dice: s.dice.slice(), held: s.held.slice(), rollsLeft: s.rollsLeft, over: false};
  if (finishIfFull(s, at)) s.last.over = true;
  else s.turn = other(seat);
  resetTurn(s);
}
// Once both columns are full the game is over and goes into the history, with every
// Yatzy of the game (on the paper sheet there are no dice, so only the 50 in its box counts).
function finishIfFull(s, at){
  if (filled(s.scores.p1) < 15 || filled(s.scores.p2) < 15) return false;
  const sheet = seat => KEYS.map(k => s.scores[seat][k] ?? null);
  s.status = 'over';
  Object.assign(s, keepLast(s.history.concat({...result(s, at), s1: sheet('p1'), s2: sheet('p2')}), s.past));
  return true;
}
function result(s, at){
  const y = seat => Math.max(s.seats[seat] && s.seats[seat].yz || 0, s.scores[seat].yatzy === 50 ? 1 : 0);
  return {at, p1: totals(s.scores.p1).total, p2: totals(s.scores.p2).total, n1: nameOf('p1', s), n2: nameOf('p2', s), y1: y('p1'), y2: y('p2')};
}
// The last entry can be taken back until the other person has rolled.
// `seat` is who asks; null means anyone (one phone passed around). `own`: on two phones without
// internet everyone has only their own column, so it counts until you roll again yourself.
export function undoAllowed(st, seat, own = false){
  if (!st || !st.last || !st.last.dice) return false;
  const L = st.last;
  if (seat && seat !== L.seat) return false;
  if (st.status === 'over') return L.over;
  return st.status === 'playing' && (own || st.turn === other(L.seat)) && !st.dice && st.rollsLeft === 3;
}
export function undoEntry(s, seat, own = false){
  if (!undoAllowed(s, seat, own)) return false;
  const L = s.last;
  // the game that ended with this entry, found by its score sheets: one played without internet may stand after it
  if (L.over) s.history = s.history.filter(h => ![['p1', h.s1], ['p2', h.s2]].every(([x, sheet]) => sheet && KEYS.every((k, i) => sheet[i] === (s.scores[x][k] ?? null))));
  delete s.scores[L.seat][L.cat];
  if (fiveOfAKind(L.dice)) countYatzy(s, L.seat, -1);
  s.status = 'playing'; s.turn = L.seat;
  s.dice = L.dice; s.held = L.held; s.rollsLeft = L.rollsLeft;
  s.last = null;
}
// A rematch starts right away with the same players; only a table without both players
// goes back to waiting (online) or to the name form (one phone).
export function newRound(s, onePhone){
  s.scores = {p1:{},p2:{}}; s.last = null;
  for (const seat of SEATS) if (s.seats[seat]) s.seats[seat].yz = 0;
  s.starter = other(s.starter); s.turn = s.starter;
  s.status = s.seats.p1 && s.seats.p2 ? 'playing' : onePhone ? 'setup' : 'waiting';
  resetTurn(s);
}
// Someone started over in the middle of a game: the other person begins now, but no game was finished
// in between (a phone that was away sees a Revanche the same way).
export function startedOver(prev, next){
  const last = st => st.history.length ? st.history[st.history.length - 1].at : '';
  return !!prev && !!next && prev.status === 'playing' && next.status === 'playing' && prev.starter !== next.starter
    && last(prev) === last(next) && filled(prev.scores.p1) + filled(prev.scores.p2) > 0;
}
// «Revanche» only follows a finished game. A second tap (or the other person's) would otherwise
// start the new game again, with the wrong person to begin. Returns false if it came too late.
export function rematch(s, onePhone){
  if (s.status !== 'over') return false;
  newRound(s, onePhone);
}
// Online: sit down with your name (and symbol). When the second person sits down the game
// starts by itself, with the first person to begin. Returns the seat, 'full', or false when
// this device already has a seat.
export function takeSeat(s, id, nick, emoji = ''){
  if (SEATS.some(seat => s.seats[seat] && s.seats[seat].id === id)) return false;
  const seat = !s.seats.p1 ? 'p1' : !s.seats.p2 ? 'p2' : null;
  if (!seat) return 'full';
  s.seats[seat] = {id, nick: String(nick || '').slice(0, 16), emoji: '', react: null, say: null, notes: [], yz: 0};
  setEmoji(s, seat, EMOJIS.includes(emoji) ? emoji : '');
  if (s.seats.p1 && s.seats.p2 && s.status === 'waiting'){
    s.status = 'playing'; s.turn = s.starter;
    resetTurn(s);
  }
  return seat;
}
// Change your own name and symbol at any time.
export function editSeat(s, seat, nick, emoji){
  const v = s.seats[seat];
  if (!v) return false;
  const n = String(nick || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  if (n) v.nick = n;
  setEmoji(s, seat, EMOJIS.includes(emoji) ? emoji : '');
}
// Each symbol once per table. Choosing yours never changes the other person's, unless they
// had the same one: then theirs goes. Nobody gets one without choosing it (or their phone
// remembering it).
function setEmoji(s, seat, emoji){
  const v = s.seats[seat], o = s.seats[other(seat)];
  v.emoji = emoji;
  if (emoji && o && o.emoji === emoji) o.emoji = '';
}
export function beginGame(s, names, emojis){
  if (s.status !== 'setup') return false;
  for (const seat of SEATS){
    const id = s.seats[seat] ? s.seats[seat].id : 'local-' + seat;
    s.seats[seat] = Object.assign({react: null, notes: []}, s.seats[seat], {id, nick: names[seat], emoji: emojis[seat] || '', yz: 0});
  }
  s.status = 'playing'; s.turn = s.starter;
  resetTurn(s);
}

// ---------- without internet ----------
// A game on the phone itself takes the names, symbols and love notes of an online table along.
export function offlineGame(table){
  const s = blank();
  for (const seat of SEATS){
    const v = table && table.seats[seat];
    if (v) s.seats[seat] = {id: 'local-' + seat, nick: v.nick, emoji: v.emoji, react: null, say: null, got: [], notes: (v.notes || []).slice(), yz: 0};
  }
  s.status = s.seats.p1 && s.seats.p2 ? 'playing' : 'setup';
  return s;
}
// Two phones: each has its own column and plays at its own pace, so the turn stays at `seat`.
// `at` identifies the game and is the same on both phones (see gameAt).
export function enterOwn(s, seat, cat, at){
  if (enterScore(s, seat, cat, at) === false) return false;
  s.turn = seat;
}
// The other person's column as their code shows it. Once both columns are full the game is over.
// A finished game takes a corrected column, but nothing unfinished (an old photo of a code, say).
export function takeColumn(s, seat, scores, yz, at){
  if (!['playing', 'over'].includes(s.status)) return false;
  if (s.status === 'over'){
    if (filled(scores) < 15) return false;
    s.status = 'playing'; s.history = s.history.filter(h => h.at !== at);
    if (s.last) s.last.over = false;
  }
  s.scores[seat] = {...scores};
  if (s.seats[seat]) s.seats[seat].yz = yz;
  finishIfFull(s, at);
}
// No camera: the other person only says their total. The game then counts without score sheets.
// Typing it again corrects it.
export const TOTAL_MAX = 374;
export function typeTotal(s, seat, total, at){
  const again = s.status === 'over' && filled(s.scores[seat]) < 15;
  if (!(again || s.status === 'playing') || filled(s.scores[other(seat)]) < 15 || !Number.isInteger(total) || total < 0 || total > TOTAL_MAX) return false;
  if (again) s.history = s.history.slice(0, -1);
  s.status = 'over';
  Object.assign(s, keepLast(s.history.concat({...result(s, at), [seat]: total}), s.past));
  resetTurn(s);
}
// The n-th game since the phones were paired at `sec` (seconds since 1970). Both phones work out
// the same time from it, so a Revanche needs no new pairing and the statistics see one game.
export const gameAt = (sec, n) => new Date((sec + n) * 1000).toISOString();

// What a phone shows as a QR code: which game it is, who plays, and its own column. One code
// does for everything: joining, a look in between, and the result.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function packCode(s, {room, sec, n, seat}){
  const nick = x => ((s.seats[x] && s.seats[x].nick) || '').replace(/\|/g, ' ');
  const emo = x => EMOJIS.indexOf(s.seats[x] && s.seats[x].emoji) + 1;
  return ['YATZY1', room || '', sec.toString(36), n, seat === 'p1' ? 1 : 2, `${emo('p1')}${emo('p2')}`, nick('p1'), nick('p2'),
    DIGITS[(s.seats[seat] && s.seats[seat].yz) || 0] + DIGITS[filled(s.scores[other(seat)])],   // own Yatzys, boxes known of the other
    KEYS.map(k => s.scores[seat][k] == null ? '-' : DIGITS[s.scores[seat][k]]).join('')].join('|');
}
// Reads it back, or null when it isn't one of ours or holds something the rules don't allow.
export function readCode(text){
  const f = String(text || '').split('|');
  if (f.length !== 10 || f[0] !== 'YATZY1') return null;
  const [, room, t, n, seat, emo, n1, n2, nums, col] = f;
  const sec = parseInt(t, 36);
  if ((room && !ROOM_RE.test(room)) || !/^[0-9a-z]{6,7}$/.test(t) || sec < 1.6e9 || sec > 4.1e9 || !/^\d{1,3}$/.test(n) || !/^[12]$/.test(seat) || !/^[0-2]{2}$/.test(emo)) return null;
  const yz = DIGITS.indexOf(nums[0]), known = DIGITS.indexOf(nums[1]);
  if (nums.length !== 2 || yz < 0 || yz > 15 || known < 0 || known > 15 || col.length !== KEYS.length) return null;
  const scores = {};
  for (let i = 0; i < KEYS.length; i++){
    if (col[i] === '-') continue;
    const v = DIGITS.indexOf(col[i]);
    if (!boxOptions(KEYS[i]).includes(v)) return null;
    scores[KEYS[i]] = v;
  }
  const who = (nick, e) => ({nick: nick.trim().slice(0, 16), emoji: EMOJIS[e - 1] || ''});
  return {room, sec, n: Number(n), seat: seat === '1' ? 'p1' : 'p2', seats: {p1: who(n1, emo[0]), p2: who(n2, emo[1])}, yz, known, scores};
}

// ---------- paper sheet (real dice on the table) ----------
// Every score a box can hold with five dice, 0 included (a box can always be scratched).
export function boxOptions(cat){
  const c = CATS.find(x => x.k === cat);
  if (!c) return [];
  const set = new Set([0]);
  if (c.up) for (let n = 1; n <= 5; n++) set.add(n * c.up);
  for (let a = 1; a <= 6; a++){
    if (cat === 'pair') set.add(2 * a);
    if (cat === 'three') set.add(3 * a);
    if (cat === 'four') set.add(4 * a);
    for (let b = 1; b <= 6; b++){
      if (cat === 'twopair' && b > a) set.add(2 * a + 2 * b);
      if (cat === 'house' && b !== a) set.add(3 * a + 2 * b);
    }
  }
  if (cat === 'small') set.add(15);
  if (cat === 'large') set.add(20);
  if (cat === 'yatzy') set.add(50);
  if (cat === 'chance') for (let v = 5; v <= 30; v++) set.add(v);
  return [...set].sort((x, y) => x - y);
}
// Like writing on paper: any box, in any order, and it can be changed later (pts null empties it).
// The turn is only a suggestion: whoever has fewer boxes filled, the starter on a tie.
export function markBox(s, seat, cat, pts, at = new Date().toISOString()){
  if (!['playing', 'over'].includes(s.status) || !SEATS.includes(seat) || !KEYS.includes(cat)) return false;
  if (pts !== null && !boxOptions(cat).includes(pts)) return false;
  if (s.status === 'over'){
    // A correction reopens the game. A changed value finishes it again at once and keeps its
    // time, which identifies the game when its result is synced to the online table.
    if (pts !== null) at = s.history[s.history.length - 1].at;
    s.status = 'playing'; s.history = s.history.slice(0, -1);
  }
  if (pts === null){ delete s.scores[seat][cat]; s.last = null; }
  else { s.scores[seat][cat] = pts; s.last = {seat, cat, pts}; }
  const a = filled(s.scores.p1), b = filled(s.scores.p2);
  s.turn = a === b ? s.starter : a < b ? 'p1' : 'p2';
  finishIfFull(s, at);
  resetTurn(s);
}
// Offline results that the online table doesn't have yet (or has with other values),
// merged into its history. Seats are matched by name, since either player may be "Spieler 1".
// With two phones both send the same game: one with the score sheets beats a typed total.
export function mergeResults(room, results){
  const norm = t => (t || '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const nick = seat => norm(room.seats[seat] && room.seats[seat].nick);
  const history = room.history.slice();
  let changed = 0;
  for (const h of results){
    const swap = !!(norm(h.n1) && norm(h.n1) === nick('p2')) || !!(norm(h.n2) && norm(h.n2) === nick('p1'));
    const e = swap ? turnGame(h) : {...h};
    const i = history.findIndex(x => x.at === e.at);
    if (i < 0){ if (!isPast(room.past, e)){ history.push(e); changed++; } continue; }
    if (!e.s1){
      if (history[i].s1) continue;
      e.y1 = Math.max(e.y1, history[i].y1); e.y2 = Math.max(e.y2, history[i].y2);   // each phone knows only its own Yatzys
    }
    if (JSON.stringify(history[i]) !== JSON.stringify(e)){ history[i] = e; changed++; }
  }
  history.sort((x, y) => x.at < y.at ? -1 : x.at > y.at ? 1 : 0);
  return {...keepLast(history, room.past), changed};
}

// ---------- the server ----------
// Top-level fields of a table that a phone may write.
export const FIELDS = ['v', 'seats', 'status', 'turn', 'starter', 'dice', 'held',
  'rollsLeft', 'rollId', 'scores', 'last', 'history', 'past', 'updatedAt'];
// Changes single fields of a stored table in place: a key such as
// 'seats.p1.notes' changes a nested field. Phone and server both use it. Returns false (and
// changes nothing) when a field isn't allowed.
export function applyPatch(data, patch){
  const paths = Object.keys(patch).map(k => k.split('.'));
  if (paths.some(path => !FIELDS.includes(path[0]) || path.some(p => !p || p === '__proto__' || p === 'constructor' || p === 'prototype'))) return false;
  for (const path of paths){
    let o = data;
    for (const p of path.slice(0, -1)){ if (!o[p] || typeof o[p] !== 'object') o[p] = {}; o = o[p]; }
    o[path[path.length - 1]] = patch[path.join('.')];
  }
  return true;
}

// ---------- my tables ----------
// The tables a phone has opened: [{id, at}], newest first. Lists from several phones
// (or from the backup under a personal code) merge into one. A table taken off the list stays in
// it as {id, at, gone: true} with the time it had, otherwise the next merge would bring it back.
// Opened again later it has a newer time and is back.
export const ROOM_RE = /^[a-z0-9-]{8,40}$/;
export const ROOMS_MAX = 50;
export function mergeRooms(...lists){
  const best = new Map();
  for (const list of lists) for (const r of Array.isArray(list) ? list : []){
    if (!r || !ROOM_RE.test(r.id) || !Number.isFinite(r.at)) continue;
    const b = best.get(r.id), gone = r.gone === true;
    if (!b || b.at < r.at || (b.at === r.at && gone)) best.set(r.id, {id: r.id, at: r.at, ...(gone ? {gone} : {})});
  }
  const all = [...best.values()].sort((a, b) => b.at - a.at), some = f => all.filter(f).slice(0, ROOMS_MAX);
  return [...some(r => !r.gone), ...some(r => r.gone)];
}
// The table in a link someone sent (…/yatzy/#raum-k3x9q2mf), or just the address itself.
export function roomFromLink(text){
  const t = String(text || '').trim();
  const i = t.lastIndexOf('#');
  const id = ((i >= 0 ? t.slice(i + 1) : t).match(/^[a-z0-9-]+/i) || [''])[0].toLowerCase();
  return ROOM_RE.test(id) ? id : null;
}
// A personal code as people type it ("Gelber Hut 31") turned into a safe address (gelber-hut-31).
export function normCode(t){
  const c = String(t || '').trim().toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
  return ROOM_RE.test(c) ? c : null;
}

// ---------- own messages ----------
// A message may begin with what it is for: «Yatzy: …» only comes after a Yatzy, «Gestrichen: …»
// only after a scratched box. Without such a word it fits every entry.
export const NOTE_FOR = ['Gestrichen', 'Mittel', 'Gut', 'Super', 'Paar', 'Strasse', 'Full House', 'Yatzy'];
export function noteParts(line){
  const m = /^\s*([^:]{2,12}?)\s*:\s*(\S.*)$/s.exec(line), kind = m && NOTE_FOR.find(k => k.toLowerCase() === m[1].toLowerCase());
  return kind ? {kind, text: m[2].trim()} : {kind: '', text: line.trim()};
}
// The message for an entry of `pts` points in the box `cat`, or '' (not every entry gets one).
// `last` is the one shown before, it doesn't come twice in a row.
export function pickNote(lines, cat, pts, last = '', random = Math.random){
  const up = CATS.find(c => c.k === cat).up, ratio = pts / BOX_MAX[cat];
  const luck = (up ? pts >= up * 4 : ratio >= 0.8) ? 'Super' : (up ? pts >= up * 3 : ratio >= 0.55) ? 'Gut' : 'Mittel';
  const [kinds, chance] = !pts ? [['Gestrichen'], 0.6]
    : cat === 'yatzy' ? [['Yatzy'], 1]
    : cat === 'small' || cat === 'large' ? [['Strasse', 'Super'], 0.8]
    : [[luck, ...(cat === 'house' ? ['Full House'] : cat === 'pair' || cat === 'twopair' ? ['Paar'] : [])], {Super: 0.85, Gut: 0.6, Mittel: 0.4}[luck]];
  const all = lines.map(noteParts), meant = all.filter(n => kinds.includes(n.kind)), open = all.filter(n => !n.kind);
  // the ones meant for this entry come first, but the others get their turn too
  const list = meant.length && (!open.length || random() < 0.7) ? meant : open;
  if (!list.length || random() >= (list === meant ? chance : cat === 'yatzy' && pts ? 1 : 0.5)) return '';
  const options = list.length > 1 ? list.filter(n => n.text !== last) : list;
  return options.length ? options[Math.floor(random() * options.length)].text : '';
}

// ---------- extras ----------
// A 💚 player and a 🥦 partner (by symbol or in the name): between them a message is a love note.
export function loveTeam(st, sender){
  const mine = st && st.seats[sender], theirs = st && st.seats[other(sender)];
  return !!mine && !!theirs && mine.emoji === '💚' && (theirs.emoji === '🥦' || (theirs.nick || '').includes('🥦'));
}
// Statistics over the finished games. The box figures (bonus, scratched boxes)
// only count games that kept their score sheet. The table keeps the last HISTORY_MAX games one by
// one; older ones live on as sums (`past`, up to and including the game `until`), so no number
// ever shrinks. Both go through addGame, so it makes no difference which games are summed up already.
const noGames = () => {
  const seat = () => ({wins: 0, best: 0, low: 0, sum: 0, y: 0, run: 0, longest: 0, margin: 0, bonus: 0, zeros: 0});
  return {n: 0, until: '', p1: seat(), p2: seat(), draws: 0, sheets: 0, streak: {seat: null, n: 0}, months: {}};
};
// The month of a game in Switzerland, the same on every phone and on the server.
const swiss = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit'}), monthsSeen = new Map();
function monthOf(at){
  if (!monthsSeen.has(at)){
    const d = new Date(at), part = t => swiss.formatToParts(d).find(p => p.type === t).value;
    monthsSeen.set(at, isNaN(d) ? '' : `${part('year')}-${part('month')}`);
  }
  return monthsSeen.get(at);
}
function addGame(t, h){
  for (const seat of SEATS){
    const v = t[seat];
    v.best = Math.max(v.best, h[seat]); v.low = t.n ? Math.min(v.low, h[seat]) : h[seat]; v.sum += h[seat];
  }
  t.n++;
  if (h.at > t.until) t.until = h.at;
  t.p1.y += h.y1; t.p2.y += h.y2;
  const w = h.p1 === h.p2 ? null : h.p1 > h.p2 ? 'p1' : 'p2', month = monthOf(h.at);
  if (month) (t.months[month] = t.months[month] || {p1: 0, p2: 0, draws: 0})[w || 'draws']++;
  if (h.s1 && h.s2){
    t.sheets++;
    for (const [seat, sh] of [['p1', h.s1], ['p2', h.s2]]){
      if (sh.slice(0, 6).reduce((a, x) => a + (x || 0), 0) >= 63) t[seat].bonus++;
      t[seat].zeros += sh.filter(x => x === 0).length;
    }
  }
  if (!w){ t.draws++; t.streak = {seat: null, n: 0}; t.p1.run = t.p2.run = 0; return; }
  const v = t[w];
  v.wins++; v.run++; t[other(w)].run = 0;
  v.longest = Math.max(v.longest, v.run);
  v.margin = Math.max(v.margin, Math.abs(h.p1 - h.p2));
  t.streak = {seat: w, n: t.streak.seat === w ? t.streak.n + 1 : 1};
}
// The games that no longer fit into the list move into the sums.
export function keepLast(history, past = null){
  const extra = history.length - HISTORY_MAX;
  if (extra <= 0) return {history, past};
  const sums = past ? structuredClone(past) : noGames();
  history.slice(0, extra).forEach(h => addGame(sums, h));
  return {history: history.slice(extra), past: sums};
}
// A game this old that isn't in the list is part of the sums already.
export const isPast = (past, h) => !!past && h.at <= past.until;
function cleanPast(t){
  const num = x => Number.isInteger(x) && x >= 0 && x < 1e7, out = noGames();
  if (!t || typeof t !== 'object' || !num(t.n) || !t.n) return null;
  for (const k of ['n', 'draws', 'sheets']) if (num(t[k])) out[k] = t[k];
  if (typeof t.until === 'string') out.until = t.until.slice(0, 40);
  for (const seat of SEATS) for (const k of Object.keys(out[seat])) if (t[seat] && num(t[seat][k])) out[seat][k] = t[seat][k];
  if (t.streak && SEATS.includes(t.streak.seat) && num(t.streak.n)) out.streak = {seat: t.streak.seat, n: t.streak.n};
  for (const [m, v] of Object.entries(t.months && typeof t.months === 'object' ? t.months : {}).slice(0, 600))
    if (/^\d{4}-\d\d$/.test(m) && v && [v.p1, v.p2, v.draws].every(num)) out.months[m] = {p1: v.p1, p2: v.p2, draws: v.draws};
  return out;
}
export function computeStats(history, past = null){
  const t = past ? structuredClone(past) : noGames();
  history.forEach(h => addGame(t, h));
  const avg = seat => t.n ? Math.round(t[seat].sum / t.n) : 0;
  return {
    games: t.n, per: {p1: t.p1, p2: t.p2}, avg: {p1: avg('p1'), p2: avg('p2')}, draws: t.draws, streak: t.streak,
    months: Object.entries(t.months).map(([month, v]) => ({month, ...v})).sort((a, b) => b.month.localeCompare(a.month)),   // newest first
    sheets: t.sheets
  };
}

// ---------- the statistics as a file ----------
// «Statistik sichern» writes the finished games with the names, never the link to the table or the
// own messages: such a file gets sent around.
const gamesIn = st => (st.past ? st.past.n : 0) + st.history.length;
export function packStats(st, at){
  return {yatzy: 'statistik', v: 1, at, names: SEATS.map(seat => nameOf(seat, st)), games: gamesIn(st), history: st.history, past: st.past};
}
// A file someone picked: {at, names, games, history, past}, or null when it isn't one of ours.
export function readStats(text){
  let f;
  try { f = JSON.parse(text); } catch { return null; }
  if (!f || f.yatzy !== 'statistik' || f.v !== 1) return null;
  const {history, past} = clean({history: f.history, past: f.past});
  const names = [0, 1].map(i => Array.isArray(f.names) && typeof f.names[i] === 'string' ? f.names[i].slice(0, 16) : '');
  return history.length || past ? {at: typeof f.at === 'string' ? f.at.slice(0, 40) : '', names, games: gamesIn({history, past}), history, past} : null;
}
// What the file has and the table doesn't: {results, past, count, match}. The two people may sit the
// other way round by now; then every game is turned round. match: the names fit the people at the
// table (a free seat fits anyone).
export function missingGames(st, file){
  const key = t => (t || '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase(), f = file.names.map(key), t = SEATS.map(seat => st.seats[seat] ? key(nameOf(seat, st)) : null);
  const fits = (a, b) => [a, b].every((n, i) => t[i] === null || t[i] === n), straight = fits(f[0], f[1]);
  const turned = !straight && (f[0] === t[1] || f[1] === t[0]) && f[0] !== t[0] && f[1] !== t[1];
  const known = new Set(st.history.map(h => h.at));
  const results = file.history.filter(h => !known.has(h.at) && !isPast(st.past, h)).map(h => turned ? turnGame(h) : h);
  const past = file.past && takesPast(st, file.past) ? (turned ? turnPast(file.past) : file.past) : null;
  return {results, past, count: results.length + (past ? past.n : 0), match: straight || (turned && fits(f[1], f[0]))};
}
const turnGame = h => ({...h, p1: h.p2, p2: h.p1, n1: h.n2, n2: h.n1, y1: h.y2, y2: h.y1, ...(h.s1 && h.s2 ? {s1: h.s2, s2: h.s1} : {})});
const turnPast = t => ({...t, p1: t.p2, p2: t.p1, streak: {...t.streak, seat: t.streak.seat && other(t.streak.seat)},
  months: Object.fromEntries(Object.entries(t.months).map(([m, v]) => [m, {p1: v.p2, p2: v.p1, draws: v.draws}]))});
// The sums of the older games fit only a table that has none, and no single game from that time:
// otherwise those would count twice.
export const takesPast = (st, past) => !st.past && !st.history.some(h => isPast(past, h));
