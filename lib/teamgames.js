// Team games for duos, trios and squads: Clue Link, Twin Minds, Split Clues and Team Trivia Race.
// They run on the talk-and-vote engine (lib/parlor.js) with its team support switched on.
const crypto = require('crypto');
const { ParlorGame, MODES, CLASSES, hiveKey, shuffle, pickOne, clean } = require('./parlor');
const { PACKS, norm, lev } = require('./sketch');
const { HIVE_PROMPTS } = require('./parlor-content');
const { TRIVIA, TWIN_PROMPTS } = require('./team-content');

const TEAM_OPTS = { teamSize: [2, 3, 4], teamPick: ['shuffle', 'pick'] };
Object.assign(MODES, {
  cluelink: { title: 'Clue Link', emblem: '🔗', min: 4, max: 30, team: true, opts: { ...TEAM_OPTS, rounds: [6, 4, 8, 10] } },
  twinminds: { title: 'Twin Minds', emblem: '👯', min: 4, max: 30, team: true, opts: { ...TEAM_OPTS, rounds: [8, 5, 12] } },
  splitclues: { title: 'Split Clues', emblem: '🧩', min: 4, max: 30, team: true, opts: { ...TEAM_OPTS, rounds: [4, 3, 6] } },
  triviarace: { title: 'Team Trivia Race', emblem: '🏁', min: 4, max: 30, team: true, opts: { ...TEAM_OPTS, length: ['normal', 'short', 'long'] } },
});

// ---------------------------------------------------------------- Clue Link
// One teammate sees the word and gives one-word clues; the rest of the team guesses. All teams race on the same word.
const LINK_WORDS = PACKS.classic.words.filter(w => /^[a-z]{4,11}$/.test(w));
class ClueLink extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'cluelink'); this.used = new Set(); }
  begin() { this.rounds = this.settings.rounds; this.newRound(); }
  newRound() {
    this.round++;
    this.tgains = {};
    const fresh = LINK_WORDS.filter(w => !this.used.has(w));
    this.word = pickOne(fresh.length ? fresh : LINK_WORDS);
    this.used.add(this.word);
    this.giver = {}; this.feed = {}; this.solved = {};
    for (const t of this.teams.list) {
      const live = t.members.filter(id => this.players[id]?.connected);
      const pool = live.length ? live : t.members;
      this.giver[t.i] = pool[(this.round - 1) % pool.length];
      this.feed[t.i] = [];
    }
    this.start0 = this.clock();
    this.go('play', 80000);
  }
  handle(id, a, v) {
    const t = this.teams.team(id);
    if (!t || this.phase !== 'play' || this.solved[t.i]) return null;
    const text = clean(v, 30);
    if (!text) return null;
    if (a === 'clue' && id === this.giver[t.i]) {
      if (/\s/.test(text)) return 'One word only!';
      const n = norm(text), w = norm(this.word);
      if (n.includes(w) || w.includes(n) || (n.length >= 4 && lev(n, w) <= 1)) return "That's too close to the word!";
      if (this.feed[t.i].filter(f => f.kind === 'clue').length >= 12) return 'That is the last clue!';
      this.feed[t.i].push({ kind: 'clue', by: id, text });
      return null;
    }
    if (a === 'guess' && id !== this.giver[t.i]) {
      const ok = norm(text) === norm(this.word) || norm(text) === norm(this.word) + 's';
      this.feed[t.i].push({ kind: 'guess', by: id, text, ok });
      if (ok) {
        const left = Math.max(0, this.deadline - this.clock()) / this.phaseMs;
        const clues = Math.max(1, this.feed[t.i].filter(f => f.kind === 'clue').length);
        const order = Object.keys(this.solved).length;
        const pts = Math.max(60, 100 + Math.round(200 * left) - 25 * (clues - 1)) + (order === 0 ? 50 : 0);
        this.solved[t.i] = { at: this.clock() - this.start0, clues, pts, by: id };
        this.awardTeam(t.i, pts);
        this.check();
      }
      return null;
    }
    return null;
  }
  check() {
    if (this.phase === 'play' && this.teams.list.every(t => this.solved[t.i] || !t.members.some(id => this.players[id]?.connected))) { this.go('reveal', 9000); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'play') this.go('reveal', 9000);
    else if (this.phase === 'reveal') this.round >= this.rounds ? this.finish() : this.newRound();
  }
  view(id) {
    const P = x => this.pub(x), t = this.teams.team(id), reveal = this.phase === 'reveal';
    const v = {};
    if (this.phase === 'play' || reveal) {
      v.giver = t ? P(this.giver[t.i]) : null;
      v.isGiver = !!t && this.giver[t.i] === id;
      v.word = reveal || v.isGiver || (t && this.solved[t.i]) || !t ? this.word : null;
      v.feed = t ? this.feed[t.i].map(f => ({ ...f, by: P(f.by) })) : [];
      v.solved = Object.fromEntries(Object.entries(this.solved).map(([k, s]) => [k, { at: s.at, clues: s.clues, pts: s.pts }]));
      if (reveal) v.feeds = this.teams.list.map(x => ({ i: x.i, giver: this.name(this.giver[x.i]), clues: this.feed[x.i].filter(f => f.kind === 'clue').map(f => f.text) }));
    }
    return v;
  }
}

// ---------------------------------------------------------------- Twin Minds
// Everyone answers a prompt; a team scores when its members write the same thing.
class TwinMinds extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'twinminds'); this.used = new Set(); }
  begin() { this.rounds = this.settings.rounds; this.newRound(); }
  newRound() {
    this.round++;
    this.tgains = {};
    const all = [...TWIN_PROMPTS, ...HIVE_PROMPTS], fresh = all.filter(q => !this.used.has(q));
    this.prompt = pickOne(fresh.length ? fresh : all);
    this.used.add(this.prompt);
    this.subs = {}; this.groups = {};
    this.go('write', 25000);
  }
  handle(id, a, v) {
    if (a !== 'write' || this.phase !== 'write' || this.teams.of[id] == null) return null;
    const t = clean(v, 30);
    if (!t) return 'Type something first';
    this.subs[id] = t;
    this.check();
    return null;
  }
  check() {
    if (this.phase === 'write' && this.active().every(id => this.subs[id] != null)) { this.score(); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'write') this.score();
    else if (this.phase === 'reveal') this.round >= this.rounds ? this.finish() : this.newRound();
  }
  score() {
    for (const t of this.teams.list) {
      const groups = [];
      for (const id of t.members) {
        const text = this.subs[id];
        if (text == null) continue;
        const k = hiveKey(text);
        if (!k) continue;
        let g = groups.find(x => x.key === k || (k.length >= 5 && x.key.length >= 5 && lev(k, x.key) <= 1));
        if (!g) groups.push(g = { key: k, ids: [] });
        g.ids.push(id);
      }
      groups.sort((a, b) => b.ids.length - a.ids.length);
      const best = groups[0] ? groups[0].ids.length : 0;
      const live = t.members.filter(id => this.players[id]?.connected).length;
      const all = best >= 2 && best >= live;
      this.groups[t.i] = { best, all };
      this.awardTeam(t.i, best >= 2 ? 100 * best + (all ? 150 : 0) : 0);
    }
    this.go('reveal', 10000);
  }
  view(id) {
    const P = x => this.pub(x), reveal = this.phase === 'reveal';
    return {
      prompt: this.prompt || null, written: Object.keys(this.subs || {}).map(P), myText: this.subs && this.subs[id] != null ? this.subs[id] : null,
      answers: reveal ? this.teams.list.map(t => ({ i: t.i, ...this.groups[t.i], list: t.members.map(m => ({ id: P(m), name: this.name(m), text: this.subs[m] || '' })) })) : null,
    };
  }
}

// ---------------------------------------------------------------- Split Clues
// Each team cracks a 4-digit vault code. Every teammate sees different clues, so they must share them.
const DIGITS = 4;
const ALL_CODES = Array.from({ length: 10 ** DIGITS }, (_, n) => String(n).padStart(DIGITS, '0').split('').map(Number));
const ORD = ['1st', '2nd', '3rd', '4th'];
function clueFor(c) {
  const i = crypto.randomInt(DIGITS);
  let j = crypto.randomInt(DIGITS - 1); if (j >= i) j++;
  switch (crypto.randomInt(9)) {
    case 0: return { text: `The ${ORD[i]} digit is ${c[i] % 2 ? 'odd' : 'even'}.`, test: d => d[i] % 2 === c[i] % 2 };
    case 1: return { text: `The ${ORD[i]} and ${ORD[j]} digits add up to ${c[i] + c[j]}.`, test: d => d[i] + d[j] === c[i] + c[j] };
    case 2: return c[i] === c[j] ? { text: `The ${ORD[i]} and ${ORD[j]} digits are the same.`, test: d => d[i] === d[j] }
      : { text: `The ${ORD[i]} digit is ${c[i] > c[j] ? 'bigger' : 'smaller'} than the ${ORD[j]}.`, test: d => (c[i] > c[j] ? d[i] > d[j] : d[i] < d[j]) };
    case 3: return c[i] !== c[j] ? { text: `The ${ORD[i]} digit is ${Math.abs(c[i] - c[j])} ${c[i] > c[j] ? 'more' : 'less'} than the ${ORD[j]}.`, test: d => d[i] - d[j] === c[i] - c[j] } : null;
    case 4: return { text: `All four digits add up to ${c.reduce((a, b) => a + b, 0)}.`, test: d => d.reduce((a, b) => a + b, 0) === c.reduce((a, b) => a + b, 0) };
    case 5: return { text: `The ${ORD[i]} digit is ${c[i] >= 5 ? '5 or more' : 'less than 5'}.`, test: d => (d[i] >= 5) === (c[i] >= 5) };
    case 6: { const k = crypto.randomInt(10); const has = c.includes(k); return { text: has ? `The code has at least one ${k}.` : `There is no ${k} in the code.`, test: d => d.includes(k) === has }; }
    case 7: return c[i] * c[j] <= 81 ? { text: `The ${ORD[i]} digit times the ${ORD[j]} is ${c[i] * c[j]}.`, test: d => d[i] * d[j] === c[i] * c[j] } : null;
    default: { const u = new Set(c).size === DIGITS; return { text: u ? 'No digit is used twice.' : 'Some digit is used more than once.', test: d => (new Set(d).size === DIGITS) === u }; }
  }
}
// Clues that point to exactly one code, shared out so each player holds only part of them.
function makePuzzle(players) {
  for (let tries = 0; tries < 200; tries++) {
    const code = ALL_CODES[crypto.randomInt(ALL_CODES.length)];
    let left = ALL_CODES, clues = [];
    while (left.length > 1 && clues.length < 14) {
      const c = clueFor(code);
      if (!c || clues.some(x => x.text === c.text)) continue;
      const next = left.filter(c.test);
      if (next.length === left.length) continue;
      left = next; clues.push(c);
    }
    if (left.length !== 1 || clues.length < players) continue;
    const hands = Array.from({ length: players }, () => []);
    shuffle(clues).forEach((c, k) => hands[k % players].push(c.text));
    // nobody may crack it alone
    const alone = hands.some(h => ALL_CODES.filter(d => clues.filter(c => h.includes(c.text)).every(c => c.test(d))).length === 1);
    if (alone && players > 1) continue;
    return { code: code.join(''), hands, count: clues.length };
  }
  return null;
}
class SplitClues extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'splitclues'); }
  begin() { this.rounds = this.settings.rounds; this.newRound(); }
  newRound() {
    this.round++;
    this.tgains = {};
    this.puz = {}; this.feed = {}; this.solved = {}; this.lock = {};
    for (const t of this.teams.list) {
      const live = t.members.filter(id => this.players[id]?.connected);
      const who = live.length ? live : t.members;
      const p = makePuzzle(who.length);
      this.puz[t.i] = { code: p.code, hand: Object.fromEntries(who.map((id, k) => [id, p.hands[k]])), wrong: 0 };
      this.feed[t.i] = [];
    }
    this.start0 = this.clock();
    this.go('play', 180000);
  }
  handle(id, a, v) {
    const t = this.teams.team(id);
    if (!t || this.phase !== 'play') return null;
    if (a === 'say') {
      const text = clean(v, 120);
      if (text) { this.feed[t.i].push({ kind: 'say', by: id, text }); if (this.feed[t.i].length > 60) this.feed[t.i].shift(); }
      return null;
    }
    if (a === 'code' && !this.solved[t.i]) {
      const code = String(v || '').replace(/\D/g, '');
      if (code.length !== DIGITS) return 'The code has 4 digits';
      if (this.clock() < (this.lock[t.i] || 0)) return 'Wait a moment before the next try';
      const pz = this.puz[t.i];
      if (code === pz.code) {
        const order = Object.keys(this.solved).length;
        const pts = Math.max(60, [300, 250, 210, 180, 160][order] ?? 140) - 20 * pz.wrong;
        this.solved[t.i] = { at: this.clock() - this.start0, pts: Math.max(50, pts), order };
        this.awardTeam(t.i, Math.max(50, pts));
        this.feed[t.i].push({ kind: 'open', by: id, text: code });
        this.check();
      } else {
        pz.wrong++;
        this.lock[t.i] = this.clock() + 3000;
        this.feed[t.i].push({ kind: 'wrong', by: id, text: code });
      }
      return null;
    }
    return null;
  }
  check() {
    if (this.phase === 'play' && this.teams.list.every(t => this.solved[t.i] || !t.members.some(id => this.players[id]?.connected))) { this.go('reveal', 9000); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'play') this.go('reveal', 9000);
    else if (this.phase === 'reveal') this.round >= this.rounds ? this.finish() : this.newRound();
  }
  view(id) {
    const P = x => this.pub(x), t = this.teams.team(id), reveal = this.phase === 'reveal';
    const v = {};
    if ((this.phase === 'play' || reveal) && this.puz) {
      const pz = t && this.puz[t.i];
      v.hand = pz ? pz.hand[id] || [] : [];
      v.mates = t ? t.members.filter(m => m !== id).map(m => ({ id: P(m), name: this.name(m), n: (pz && pz.hand[m] || []).length })) : [];
      v.feed = t ? this.feed[t.i].map(f => ({ ...f, by: P(f.by) })) : [];
      v.solved = Object.fromEntries(Object.entries(this.solved).map(([k, s]) => [k, { at: s.at, pts: s.pts, order: s.order }]));
      v.locked = t ? Math.max(0, (this.lock[t.i] || 0) - this.clock()) : 0;
      v.wrong = pz ? pz.wrong : 0;
      if (reveal || (t && this.solved[t.i])) v.code = pz ? pz.code : null;
      if (reveal) v.codes = this.teams.list.map(x => ({ i: x.i, code: this.puz[x.i].code }));
    }
    return v;
  }
}

// ---------------------------------------------------------------- Team Trivia Race
// Every player answers; each team's car moves by the share of its members who got it right.
const TRACK = { short: 60, normal: 100, long: 150 };
class TriviaRace extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'triviarace'); }
  begin() {
    this.goal = TRACK[this.settings.length];
    this.pos = Object.fromEntries(this.teams.list.map(t => [t.i, 0]));
    this.deck = shuffle(TRIVIA);
    this.rounds = 0; this.winners = null; this.order = [];
    this.ask();
  }
  ask() {
    this.round++;
    this.tgains = {};
    const q = this.deck[(this.round - 1) % this.deck.length];
    this.q = { text: q[0], options: shuffle(q.slice(1)) };
    this.q.answer = this.q.options.indexOf(q[1]);
    this.answers = {}; this.moved = {};
    this.go('ask', 15000);
  }
  handle(id, a, v) {
    if (a !== 'answer' || this.phase !== 'ask' || this.teams.of[id] == null || this.answers[id] != null) return null;
    const i = Math.floor(Number(v));
    if (!(i >= 0 && i < 4)) return null;
    this.answers[id] = { i, at: this.clock() };
    this.check();
    return null;
  }
  check() {
    if (this.phase === 'ask' && this.active().every(id => this.answers[id] != null)) { this.move(); return true; }
    return false;
  }
  move() {
    for (const t of this.teams.list) {
      const live = t.members.filter(id => this.players[id]?.connected || this.answers[id]);
      if (!live.length) continue;
      const right = live.filter(id => this.answers[id] && this.answers[id].i === this.q.answer).length;
      const step = Math.round(12 * right / live.length) + (right === live.length ? 3 : 0);
      this.moved[t.i] = step;
      this.pos[t.i] = Math.min(this.goal, this.pos[t.i] + step);
      this.awardTeam(t.i, step);
    }
    const done = this.teams.list.filter(t => this.pos[t.i] >= this.goal && !this.order.includes(t.i));
    this.order.push(...done.map(t => t.i));
    this.go('show', 5000);
  }
  timeout() {
    if (this.phase === 'ask') this.move();
    else if (this.phase === 'show') {
      if (this.order.length || this.round >= 40) this.finish();
      else this.ask();
    }
  }
  next() { if (this.phase === 'show') this.timeout(); }
  finish() {
    // the team over the line first wins; everyone else by how far they got
    for (const t of this.teams.list) this.tscore[t.i] = this.pos[t.i] + (this.order.includes(t.i) ? 1000 - 10 * this.order.indexOf(t.i) : 0);
    this.finishTeams({ goal: this.goal, pos: { ...this.pos } });
  }
  view(id) {
    const P = x => this.pub(x), show = this.phase === 'show';
    const v = { goal: this.goal || TRACK[this.settings.length], pos: this.pos || {}, moved: this.moved || {} };
    if (this.q && (this.phase === 'ask' || show)) {
      v.q = { text: this.q.text, options: this.q.options, answer: show ? this.q.answer : null };
      v.myAnswer = this.answers[id] ? this.answers[id].i : null;
      v.answered = Object.keys(this.answers).map(P);
      if (show) v.right = Object.entries(this.answers).filter(([, x]) => x.i === this.q.answer).map(([k]) => P(k));
    }
    return v;
  }
}

Object.assign(CLASSES, { cluelink: ClueLink, twinminds: TwinMinds, splitclues: SplitClues, triviarace: TriviaRace });
module.exports = { ClueLink, TwinMinds, SplitClues, TriviaRace, makePuzzle, LINK_WORDS, TEAM_MODES: ['cluelink', 'twinminds', 'splitclues', 'triviarace'] };
