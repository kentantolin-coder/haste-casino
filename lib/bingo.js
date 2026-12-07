// Bingo Hall: 75-ball bingo for up to 30 players. Each player gets their own card, the caller draws a ball
// every few seconds, and the first players to complete the round's pattern and shout BINGO win it.
// A claim is checked against the balls actually called, so marking your card is only a help for you.
// Players who complete the pattern on the same ball share the win (claims get a short grace window).
const crypto = require('crypto');

const MAX_PLAYERS = 30;
const LETTERS = 'BINGO';
const PATTERNS = {
  line: { name: 'Any line', desc: 'A full row, column or diagonal' },
  corners: { name: 'Four corners', desc: 'All four corner squares' },
  x: { name: 'Big X', desc: 'Both diagonals' },
  frame: { name: 'Picture frame', desc: 'The whole outer edge' },
  full: { name: 'Blackout', desc: 'Every square on the card' },
};
const SPEEDS = { fast: 3000, normal: 5000, slow: 7500 };
const START_MS = 4000;       // "eyes down" before the first ball
const GRACE_MS = 2500;       // others who complete on the same ball can still claim
const BREAK_MS = 9000;       // between rounds of a series
const BAD_CLAIM_BALLS = 2;   // a false BINGO locks you out for this many balls

// Each mask is a list of cell indexes (row * 5 + col) that must all be covered.
const ROWS = [0, 1, 2, 3, 4].map(r => [0, 1, 2, 3, 4].map(c => r * 5 + c));
const COLS = [0, 1, 2, 3, 4].map(c => [0, 1, 2, 3, 4].map(r => r * 5 + c));
const DIAG = [[0, 6, 12, 18, 24], [4, 8, 12, 16, 20]];
const MASKS = {
  line: [...ROWS, ...COLS, ...DIAG],
  corners: [[0, 4, 20, 24]],
  x: [[...new Set([...DIAG[0], ...DIAG[1]])]],
  frame: [[...new Set([...ROWS[0], ...ROWS[4], ...COLS[0], ...COLS[4]])]],
  full: [[...Array(25).keys()]],
};

const letterOf = n => LETTERS[Math.floor((n - 1) / 15)];
const shuffle = (a, rand = () => crypto.randomInt(1 << 30) / (1 << 30)) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// A card: 25 numbers row by row; column c holds numbers from c*15+1 to c*15+15; the centre is free (0).
function makeCard() {
  const cols = [0, 1, 2, 3, 4].map(c => shuffle(Array.from({ length: 15 }, (_, i) => c * 15 + i + 1)).slice(0, 5));
  const card = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) card.push(r === 2 && c === 2 ? 0 : cols[c][r]);
  return card;
}
const covered = (card, called) => card.map(n => n === 0 || called.has(n));
// How many more balls the best line of the pattern still needs.
function need(card, called, pattern) {
  const cov = covered(card, called);
  return Math.min(...MASKS[pattern].map(m => m.filter(i => !cov[i]).length));
}

class BingoGame {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.type = 'bingo';
    this.hostId = hostId;
    this.settings = { pattern: 'line', speed: 'normal', rounds: 3, dealer: opts.dealer === 'raprap' ? 'raprap' : 'lyra', maxPlayers: MAX_PLAYERS };
    this.setSettings(opts);
    this.players = {};
    this.phase = 'lobby'; // lobby | playing | break | final
    this.round = 0;       // bumps on every change the client should animate
    this.game = 0;        // which round of the series
    this.series = null;
    this.balls = [];      // the draw order for this round
    this.called = [];
    this.nextAt = 0;
    this.claimUntil = 0;
    this.roundResult = null;
    this.result = null;
    this.speech = null;
    this.speechN = 0;
    this.clock = () => Date.now();
  }

  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  say(text) { this.speech = { n: ++this.speechN, text }; }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    if (Object.keys(this.players).length >= MAX_PLAYERS) return `This hall is full (${MAX_PLAYERS} players max)`;
    this.players[id] = { id, name, connected: true, card: makeCard(), playing: this.phase === 'lobby', claimed: false, lockUntil: 0, wins: 0 };
    return null;
  }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    delete this.players[id];
    return null;
  }
  inSeries() { return !!this.series && !this.series.done; }
  setSettings({ pattern, speed, rounds, dealer } = {}) {
    if (this.inSeries()) return 'Change the settings when this game ends';
    if (PATTERNS[pattern]) this.settings.pattern = pattern;
    if (SPEEDS[speed]) this.settings.speed = speed;
    rounds = Math.floor(Number(rounds));
    if (rounds >= 1 && rounds <= 5) this.settings.rounds = rounds;
    if (dealer === 'lyra' || dealer === 'raprap') this.settings.dealer = dealer;
    return null;
  }
  // A fresh card between rounds (not during one).
  newCard(id) {
    const p = this.players[id];
    if (!p) return 'Join first';
    if (this.phase === 'playing' && p.playing) return 'Finish this round first';
    p.card = makeCard();
    return null;
  }

  // Host's start: the first round of a new game, or the next round straight away.
  start() {
    if (this.phase === 'playing') return 'A round is already on';
    if (!Object.values(this.players).some(p => p.connected)) return 'Nobody is here to play';
    if (!this.inSeries()) {
      this.series = { rounds: this.settings.rounds, pattern: this.settings.pattern, wins: {}, names: {}, done: false };
      for (const p of Object.values(this.players)) p.wins = 0;
      this.result = null;
    }
    this.game++;
    const se = this.series;
    se.game = (se.game || 0) + 1;
    // Later rounds of a series step up the pattern when the host picked "Any line".
    const ladder = ['line', 'corners', 'x', 'frame', 'full'];
    se.patternNow = se.pattern === 'line' && se.game > 1 ? ladder[Math.min(ladder.length - 1, se.game - 1)] : se.pattern;
    this.balls = shuffle(Array.from({ length: 75 }, (_, i) => i + 1));
    this.called = [];
    this.claimUntil = 0;
    this.roundResult = null;
    for (const p of Object.values(this.players)) {
      Object.assign(p, { playing: p.connected, claimed: false, lockUntil: 0 });
      if (se.game > 1) p.card = makeCard();
    }
    this.phase = 'playing';
    this.nextAt = this.clock() + START_MS;
    this.say(se.game === 1 ? `Eyes down! Tonight's pattern: ${PATTERNS[se.patternNow].name}.` : `Round ${se.game}: ${PATTERNS[se.patternNow].name}. Eyes down!`);
    this.round++;
    return null;
  }

  callNext() {
    const n = this.balls[this.called.length];
    if (!n) return;
    this.called.push(n);
    const extra = n === 1 ? 'Kelly’s eye' : n === 22 ? 'two little ducks' : n === 11 ? 'legs eleven' : n === 75 ? 'last ball' : '';
    this.say(`${letterOf(n)} ${n}${extra ? ` · ${extra}` : ''}`);
    this.round++;
  }

  claim(id) {
    const p = this.players[id];
    if (!p || !p.playing || this.phase !== 'playing' || p.claimed) return null;
    if (p.lockUntil > this.called.length) return `Wait ${p.lockUntil - this.called.length} more ball${p.lockUntil - this.called.length === 1 ? '' : 's'}`;
    const pattern = this.series.patternNow;
    if (need(p.card, new Set(this.called), pattern) > 0) {
      p.lockUntil = this.called.length + BAD_CLAIM_BALLS;
      this.say(`Not quite, ${p.name}! Keep playing.`);
      this.round++;
      return 'Not a bingo yet. You can claim again in 2 balls.';
    }
    p.claimed = true;
    p.claimAt = this.called.length;
    if (!this.claimUntil) {
      this.claimUntil = this.clock() + GRACE_MS;
      this.say(`BINGO from ${p.name}! Checking cards…`);
    }
    this.round++;
    return null;
  }

  finishRound() {
    const se = this.series, now = this.clock();
    const winners = Object.values(this.players).filter(p => p.claimed);
    for (const p of winners) { p.wins++; se.wins[p.id] = (se.wins[p.id] || 0) + 1; }
    for (const p of Object.values(this.players)) if (p.playing) se.names[p.id] = p.name;
    this.roundResult = { game: se.game, pattern: se.patternNow, balls: this.called.length, winners: winners.map(p => p.id) };
    this.say(winners.length ? `${winners.map(p => p.name).join(' & ')} win${winners.length === 1 ? 's' : ''} round ${se.game}!` : 'No bingo this round.');
    if (se.game >= se.rounds) {
      se.done = true;
      const st = this.table();
      this.result = { id: `${this.id}:${this.game}`, standings: st, winners: st[0] && st[0].score > 0 ? st.filter(s => s.place === 1).map(s => s.id) : [], played: se.rounds };
      this.phase = 'final';
    } else {
      this.phase = 'break';
      this.nextAt = now + BREAK_MS;
    }
    this.round++;
  }

  // Series standings: round wins, ties share a place.
  table() {
    const se = this.series;
    if (!se) return [];
    const ids = new Set([...Object.keys(se.names), ...Object.values(this.players).filter(p => p.playing).map(p => p.id)]);
    const rows = [...ids].map(id => ({ id, name: this.players[id]?.name || se.names[id], score: se.wins[id] || 0 }));
    rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    rows.forEach((r, i) => { r.place = i && r.score === rows[i - 1].score ? rows[i - 1].place : i + 1; });
    return rows;
  }

  tick() {
    const now = this.clock();
    if (this.phase === 'playing') {
      if (this.claimUntil && now >= this.claimUntil) { this.finishRound(); return true; }
      if (!this.claimUntil && now >= this.nextAt) {
        if (this.called.length >= 75 || !Object.values(this.players).some(p => p.playing && p.connected)) { this.finishRound(); return true; }
        this.callNext();
        this.nextAt = now + SPEEDS[this.settings.speed];
        return true;
      }
    }
    if (this.phase === 'break' && now >= this.nextAt) { this.nextAt = 0; return !this.start(); }
    return false;
  }

  viewFor(id) {
    const P = x => this.pub(x), me = this.players[id], se = this.series;
    const called = new Set(this.called);
    const pattern = se && this.phase !== 'lobby' && this.phase !== 'final' ? se.patternNow : se?.patternNow || this.settings.pattern;
    const v = {
      kind: 'bingo', type: 'bingo', id: this.id, phase: this.phase, round: this.round, isHost: id === this.hostId,
      settings: this.settings, patterns: PATTERNS, masks: MASKS, speeds: SPEEDS, serverTime: this.clock(), nextAt: this.nextAt || null,
      claimUntil: this.claimUntil || null, called: this.called, pattern, speech: this.speech,
      series: se ? { game: se.game, rounds: se.rounds, done: se.done } : null,
      players: Object.values(this.players).map(p => ({
        id: P(p.id), name: p.name, connected: p.connected, playing: p.playing, claimed: p.claimed, wins: p.wins,
        need: p.playing && this.phase === 'playing' ? need(p.card, called, pattern) : null,
      })),
    };
    if (me) v.me = { id: P(id), name: me.name, card: me.card, playing: me.playing, claimed: me.claimed, lock: Math.max(0, me.lockUntil - this.called.length), wins: me.wins };
    if (this.roundResult) v.roundResult = { ...this.roundResult, winners: this.roundResult.winners.map(P) };
    if (se) v.table = this.table().map(r => ({ ...r, id: P(r.id) }));
    if (this.result) v.result = { ...this.result, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id) })) };
    return v;
  }
}

module.exports = { BingoGame, makeCard, need, MASKS, PATTERNS, letterOf, MAX_PLAYERS };
