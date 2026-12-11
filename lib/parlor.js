// Talk-and-vote party games: Odd One Out, Draw & Pass, Fib Finder, Caption It, Hive Mind and Who Said That?
// One base class runs the lobby, players, timers and results; each game adds its own phases.
const crypto = require('crypto');
const { PALETTE, SIZES, W, H, norm, lev } = require('./sketch');
const C = require('./parlor-content');
const { Teams } = require('./teams');

const shuffle = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pickOne = arr => arr[crypto.randomInt(arr.length)];
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

// Per game: title, player limits and the host's settings (allowed values, the first is the default).
const MODES = {
  oddone: { title: 'Odd One Out', emblem: '🕵️', min: 3, max: 12, opts: { rounds: [3, 5, 8], laps: ['auto', 1, 2] } },
  telephone: { title: 'Draw & Pass', emblem: '📞', min: 3, max: 12, opts: { drawTime: [60, 45, 90, 120], steps: ['all', 4, 6, 8] } },
  fib: { title: 'Fib Finder', emblem: '🤥', min: 2, max: 16, opts: { rounds: [7, 5, 10] } },
  caption: { title: 'Caption It', emblem: '😂', min: 3, max: 16, opts: { rounds: [5, 3, 8] } },
  hive: { title: 'Hive Mind', emblem: '🧠', min: 2, max: 30, opts: { rounds: [8, 5, 12] } },
  whosaid: { title: 'Who Said That?', emblem: '🎤', min: 3, max: 16, opts: { perPlayer: [2, 1, 3], items: [12, 8, 16, 'all'] } },
};

class ParlorGame {
  constructor(id, hostId, type) {
    if (!MODES[type]) throw new Error('unknown parlor game ' + type);
    this.id = id; this.hostId = hostId; this.type = type; this.mode = MODES[type];
    this.title = this.mode.title;
    this.settings = { maxPlayers: this.mode.max };
    for (const [k, vals] of Object.entries(this.mode.opts)) this.settings[k] = vals[0];
    this.players = {};
    this.phase = 'lobby';
    this.deadline = 0; this.phaseMs = 0;
    this.round = 0; this.rounds = 0;
    this.gameNo = 0; this.result = null;
    this.roster = [];
    this.gains = {};   // points won in the last scored step, shown on the reveal screen
    this.clock = () => Date.now();
    // team games: duos, trios or squads, with a score per team
    if (this.mode.team) { this.teams = new Teams({ on: true }); this.syncTeams(); }
    this.tscore = {}; this.tgains = {};
  }
  syncTeams() { if (this.teams) this.teams.settings({ size: this.settings.teamSize, mode: this.settings.teamPick }); }

  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  name(id) { return this.players[id] ? this.players[id].name : 'Someone'; }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    if (Object.keys(this.players).length >= this.mode.max) return `This room is full (${this.mode.max} players max)`;
    this.players[id] = { id, name, connected: true, score: 0 };
    return null;
  }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    delete this.players[id];
    this.roster = this.roster.filter(x => x !== id);
    if (this.teams) this.teams.remove(id);
    if (this.phase !== 'lobby' && this.phase !== 'final') this.check();
    return null;
  }
  setSettings(s = {}) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Change the settings when this game ends';
    for (const [k, vals] of Object.entries(this.mode.opts)) {
      if (s[k] == null) continue;
      const v = vals.find(x => String(x) === String(s[k]));
      if (v != null) this.settings[k] = v;
    }
    this.syncTeams();
    return null;
  }
  here() { return Object.values(this.players).filter(p => p.connected).map(p => p.id); }
  // players taking part right now: in the roster and still connected
  active() { return this.roster.filter(id => this.players[id]?.connected); }

  start() {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'A game is already running';
    const here = this.here();
    if (here.length < this.mode.min) return `You need at least ${this.mode.min} players`;
    for (const p of Object.values(this.players)) p.score = 0;
    this.gameNo++;
    this.result = null; this.round = 0; this.gains = {};
    this.roster = shuffle(here);
    this.tscore = {}; this.tgains = {};
    if (this.teams) { this.teams.form(this.roster); for (const t of this.teams.list) this.tscore[t.i] = 0; }
    return this.begin() || null;
  }
  go(phase, ms) {
    this.phase = phase;
    this.phaseMs = ms || 0;
    this.deadline = ms ? this.clock() + ms : 0;
  }
  award(id, pts) {
    if (!pts || !this.players[id]) return;
    this.players[id].score += pts;
    this.gains[id] = (this.gains[id] || 0) + pts;
  }
  awardTeam(i, pts) {
    if (!pts || this.tscore[i] == null) return;
    this.tscore[i] += pts;
    this.tgains[i] = (this.tgains[i] || 0) + pts;
  }
  // team games: everyone in a team shares its place and score
  finishTeams(extra = {}) {
    const rows = this.teams.list.filter(t => t.members.length).map(team => ({ team, score: this.tscore[team.i] || 0 })).sort((a, b) => b.score - a.score);
    this.result = this.teams.playerResult(`${this.id}:${this.gameNo}`, rows, id => this.name(id), { played: Math.max(1, this.round), ...extra });
    this.go('final', 0);
  }
  finish() {
    if (this.teams) return this.finishTeams();
    const rows = this.roster.concat(Object.keys(this.players).filter(id => !this.roster.includes(id) && this.players[id].score))
      .filter(id => this.players[id]).map(id => ({ id, name: this.players[id].name, score: this.players[id].score }));
    rows.sort((a, b) => b.score - a.score);
    rows.forEach((r, i) => { r.place = i && r.score === rows[i - 1].score ? rows[i - 1].place : i + 1; });
    this.result = { id: `${this.id}:${this.gameNo}`, standings: rows, winners: rows[0] && rows[0].score > 0 ? rows.filter(r => r.place === 1).map(r => r.id) : [], played: Math.max(1, this.round) };
    this.go('final', 0);
  }
  tick() {
    if (this.phase === 'lobby' || this.phase === 'final') return false;
    if (this.deadline && this.clock() >= this.deadline) { this.timeout(); return true; }
    return this.check();
  }
  // Ends a step early once everyone it waits for is done. Returns true if something changed.
  check() { return false; }

  act(id, a, v) {
    if (!this.players[id]) return null;
    if (a === 'next' && id === this.hostId && this.phase !== 'lobby' && this.phase !== 'final') { this.next(); return null; }
    if (this.teams && a === 'tpick') return this.phase === 'lobby' || this.phase === 'final' ? this.teams.pick(id, v, this.here().length) : null;
    if (this.teams && a === 'tname') return this.teams.rename(id, v);
    return this.handle(id, a, v);
  }
  // the host skips ahead on a reveal screen
  next() { if (this.phase === 'reveal' || this.phase === 'replay') this.timeout(); }

  baseView(id) {
    const P = x => this.pub(x), me = this.players[id];
    const v = {
      kind: 'parlor', type: this.type, title: this.title, emblem: this.mode.emblem, id: this.id, phase: this.phase, isHost: id === this.hostId,
      settings: { ...this.settings }, options: this.mode.opts, min: this.mode.min, serverTime: this.clock(), deadline: this.deadline || null, phaseMs: this.phaseMs,
      round: this.round, rounds: this.rounds,
      players: Object.values(this.players).map(p => ({ id: P(p.id), name: p.name, connected: p.connected, score: p.score, playing: this.roster.includes(p.id), host: p.id === this.hostId })),
      gains: Object.fromEntries(Object.entries(this.gains).map(([k, n]) => [P(k), n])),
    };
    if (this.teams) {
      v.teams = this.teams.view(P, x => this.name(x), id, this.here().length);
      v.tscore = this.tscore; v.tgains = this.tgains;
    }
    if (me) v.me = { id: P(id), name: me.name, score: me.score, playing: this.roster.includes(id) };
    if (this.result) v.result = { ...this.result, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id) })),
      teams: this.result.teams ? this.result.teams.map(t => ({ ...t, members: t.members.map(P) })) : undefined };
    return v;
  }
  viewFor(id) { return Object.assign(this.baseView(id), this.view(id)); }
}

// ---------------------------------------------------------------- Odd One Out
class OddOneOut extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'oddone'); this.usedWords = new Set(); }
  begin() { this.rounds = this.settings.rounds; this.newRound(); }
  newRound() {
    const ids = this.active();
    if (ids.length < 3) return this.finish();
    this.round++;
    this.gains = {};
    const cats = Object.keys(C.ODD_CATEGORIES);
    this.cat = pickOne(cats);
    const words = C.ODD_CATEGORIES[this.cat];
    const fresh = words.filter(w => !this.usedWords.has(w));
    this.word = pickOne(fresh.length ? fresh : words);
    this.usedWords.add(this.word);
    this.odd = pickOne(ids);
    // clue order: start somewhere new each round; the odd one out never goes first
    let order = [...ids.slice((this.round - 1) % ids.length), ...ids.slice(0, (this.round - 1) % ids.length)];
    if (order[0] === this.odd) order = [...order.slice(1), order[0]];
    const laps = this.settings.laps === 'auto' ? (ids.length <= 6 ? 2 : 1) : this.settings.laps;
    this.lapLen = order.length;
    this.turns = Array.from({ length: laps }, () => order).flat();
    this.turnIdx = 0; this.clues = []; this.votes = {}; this.out = null; this.caught = false; this.guess = null; this.options = [];
    this.go('clue', 30000);
    this.skipGone();
  }
  current() { return this.turns[this.turnIdx]; }
  skipGone() {
    while (this.turnIdx < this.turns.length && !this.players[this.current()]?.connected) this.turnIdx++;
    if (this.turnIdx >= this.turns.length) this.go('vote', 45000);
  }
  nextTurn(text) {
    this.clues.push({ id: this.current(), text, lap: Math.floor(this.turnIdx / this.lapLen) + 1 });
    this.turnIdx++;
    this.go('clue', 30000);
    this.skipGone();
  }
  handle(id, a, v) {
    if (a === 'clue' && this.phase === 'clue' && id === this.current()) {
      const t = clean(v, 24);
      if (!t) return 'Type a clue first';
      if (id !== this.odd && norm(t).includes(norm(this.word))) return "You can't say the word itself!";
      this.nextTurn(t);
      return null;
    }
    if (a === 'vote' && this.phase === 'vote' && this.roster.includes(id)) {
      const t = this.byPub(v);
      if (!t || t === id || !this.roster.includes(t)) return null;
      this.votes[id] = t;
      this.check();
      return null;
    }
    if (a === 'guess' && this.phase === 'guess' && id === this.odd) {
      const w = this.options[Math.floor(Number(v))];
      if (w == null) return null;
      this.guess = w;
      this.score();
      return null;
    }
    return null;
  }
  check() {
    if (this.phase === 'clue' && !this.players[this.current()]?.connected) { this.nextTurn('…'); return true; }
    if (this.phase === 'vote' && this.active().every(id => this.votes[id])) { this.tally(); return true; }
    if ((this.phase === 'clue' || this.phase === 'vote' || this.phase === 'guess') && !this.players[this.odd]?.connected) { this.oddLeft = true; this.score(); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'clue') this.nextTurn('…');
    else if (this.phase === 'vote') this.tally();
    else if (this.phase === 'guess') this.score();
    else if (this.phase === 'reveal') { this.oddLeft = false; this.round >= this.rounds ? this.finish() : this.newRound(); }
  }
  tally() {
    const n = {};
    for (const t of Object.values(this.votes)) n[t] = (n[t] || 0) + 1;
    const top = Math.max(0, ...Object.values(n));
    const lead = Object.keys(n).filter(k => n[k] === top);
    this.out = top > 0 && lead.length === 1 ? lead[0] : null;
    this.caught = this.out === this.odd;
    if (this.caught) {
      const words = C.ODD_CATEGORIES[this.cat];
      this.options = shuffle([this.word, ...shuffle(words.filter(w => w !== this.word)).slice(0, 7)]);
      this.go('guess', 25000);
    } else this.score();
  }
  score() {
    this.gains = {};
    if (this.oddLeft) {
      for (const id of this.roster) if (id !== this.odd) this.award(id, 50);
    } else if (!this.caught) this.award(this.odd, 300);
    else {
      for (const id of this.roster) if (id !== this.odd) this.award(id, this.votes[id] === this.odd ? 150 : 50);
      if (this.guess === this.word) this.award(this.odd, 250);
    }
    this.go('reveal', 10000);
  }
  view(id) {
    const P = x => this.pub(x), isOdd = id === this.odd, playing = this.roster.includes(id);
    const reveal = this.phase === 'reveal' || this.phase === 'final';
    const v = {
      cat: this.cat || null, turn: this.phase === 'clue' ? P(this.current()) : null, turnNo: this.turnIdx + 1, turnsTotal: this.turns ? this.turns.length : 0,
      clues: (this.clues || []).map(c => ({ id: P(c.id), text: c.text, lap: c.lap })),
      role: !playing || this.phase === 'lobby' ? 'watch' : isOdd ? 'odd' : 'in',
      word: this.phase !== 'lobby' && (reveal || !isOdd) ? this.word : null,
      votedN: Object.keys(this.votes || {}).length, // how many, never who myVote: this.votes && this.votes[id] ? P(this.votes[id]) : null,
      wordOptions: this.phase === 'guess' ? this.options : null,
    };
    if (reveal && this.cat) Object.assign(v, { odd: P(this.odd), out: this.out ? P(this.out) : null, caught: this.caught, guess: this.guess, oddLeft: !!this.oddLeft, votes: Object.entries(this.votes).map(([a, b]) => [P(a), P(b)]) });
    return v;
  }
}

// ---------------------------------------------------------------- Draw & Pass
const MAX_OPS = 3000, MAX_POINTS = 60000;
// Checks a drawing from the browser: the same operations Sketch Clash uses.
function cleanDrawing(list) {
  if (!Array.isArray(list)) return [];
  const out = []; let pts = 0;
  for (const op of list.slice(0, MAX_OPS)) {
    if (!op || typeof op !== 'object') continue;
    const c = PALETTE.includes(op.c) ? op.c : null;
    if (op.t === 's' && SIZES.includes(op.w) && (c || op.c === 'erase') && Array.isArray(op.p) && op.p.length >= 2 && op.p.length <= 2000) {
      const p = op.p.slice(0, op.p.length & ~1).map((v, i) => Math.max(0, Math.min(i % 2 ? H : W, Math.round(Number(v) || 0))));
      if (pts + p.length > MAX_POINTS) break;
      pts += p.length;
      out.push({ t: 's', c: op.c, w: op.w, p });
    } else if (op.t === 'f' && c) {
      out.push({ t: 'f', c, x: Math.max(0, Math.min(W - 1, Math.round(Number(op.x) || 0))), y: Math.max(0, Math.min(H - 1, Math.round(Number(op.y) || 0))) });
    }
  }
  return out;
}
class DrawAndPass extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'telephone'); }
  begin() {
    const n = this.roster.length;
    this.steps = this.settings.steps === 'all' ? Math.min(n, 10) : Math.min(n, this.settings.steps);
    this.rounds = this.steps;
    this.chains = this.roster.map(owner => ({ owner, entries: [] }));
    const ideas = shuffle(C.TELEPHONE_IDEAS); // a different idea for everyone
    this.ideas = Object.fromEntries(this.roster.map((id, i) => [id, ideas[i % ideas.length]]));
    this.step = -1;
    this.nextStep();
  }
  kindOf(step) { return step % 2 === 0 ? 'text' : 'draw'; }
  chainFor(id, step = this.step) {
    const i = this.roster.indexOf(id), n = this.roster.length;
    return i < 0 ? -1 : (i - step + n * 20) % n;
  }
  nextStep() {
    this.step++;
    this.round = this.step + 1;
    if (this.step >= this.steps) {
      this.rp = { chain: 0, idx: 0 };
      this.likes = {};
      return this.go('replay', 12000);
    }
    this.subs = {};
    const ms = this.step === 0 ? 45000 : this.kindOf(this.step) === 'draw' ? this.settings.drawTime * 1000 : 35000;
    this.go(this.step === 0 ? 'write' : this.kindOf(this.step) === 'draw' ? 'draw' : 'guess', ms + 1500); // a moment for late drawings to arrive
  }
  closeStep() {
    for (const id of this.roster) {
      const ch = this.chains[this.chainFor(id)];
      if (!ch) continue;
      const kind = this.kindOf(this.step);
      const sub = this.subs[id];
      ch.entries[this.step] = kind === 'text'
        ? { by: id, kind, text: sub != null ? sub : this.step === 0 ? this.ideas[id] : '(no guess)', likes: new Set() }
        : { by: id, kind, ops: sub || [], likes: new Set() };
    }
    this.nextStep();
  }
  // the entry this player works from at the current step
  prompt(id) {
    if (this.step <= 0) return null;
    const ch = this.chains[this.chainFor(id)];
    return ch ? ch.entries[this.step - 1] : null;
  }
  handle(id, a, v) {
    if (a === 'submit' && ['write', 'draw', 'guess'].includes(this.phase) && this.roster.includes(id)) {
      if (this.kindOf(this.step) === 'draw') this.subs[id] = cleanDrawing(v);
      else {
        const t = clean(v, 80);
        if (!t) return 'Type something first';
        this.subs[id] = t;
      }
      this.check();
      return null;
    }
    if (a === 'like' && this.phase === 'replay' && v && typeof v === 'object') {
      const c = Math.floor(Number(v.chain)), i = Math.floor(Number(v.idx));
      const e = this.chains[c]?.entries[i];
      if (!e || !this.revealed(c, i) || e.by === id || e.likes.has(id)) return null;
      e.likes.add(id);
      this.award(e.by, 100);
      return null;
    }
    return null;
  }
  revealed(c, i) { return c < this.rp.chain || (c === this.rp.chain && i <= this.rp.idx); }
  check() {
    if (['write', 'draw', 'guess'].includes(this.phase) && this.active().every(id => this.subs[id] != null)) { this.closeStep(); return true; }
    return false;
  }
  timeout() {
    if (['write', 'draw', 'guess'].includes(this.phase)) return this.closeStep();
    if (this.phase === 'replay') {
      const ch = this.chains[this.rp.chain];
      if (this.rp.idx < ch.entries.length - 1) this.rp.idx++;
      else if (this.rp.chain < this.chains.length - 1) this.rp = { chain: this.rp.chain + 1, idx: 0 };
      else return this.finish();
      this.go('replay', this.chains[this.rp.chain].entries[this.rp.idx].kind === 'draw' ? 12000 : 8000);
    }
  }
  // A drawing, fetched separately (drawings are too big to send with every update).
  drawing(id, c, i) {
    c = Math.floor(Number(c)); i = Math.floor(Number(i));
    const e = this.chains?.[c]?.entries[i];
    if (!e || e.kind !== 'draw') return null;
    const mine = ['guess'].includes(this.phase) && this.chainFor(id) === c && i === this.step - 1 && this.roster.includes(id);
    if (mine || ((this.phase === 'replay' && this.revealed(c, i)) || this.phase === 'final')) return e.ops;
    return null;
  }
  view(id) {
    const P = x => this.pub(x), playing = this.roster.includes(id);
    const v = { steps: this.steps || 0, step: this.step, done: this.subs ? Object.keys(this.subs).map(P) : [] };
    if (['write', 'draw', 'guess'].includes(this.phase) && playing) {
      const c = this.chainFor(id), pr = this.prompt(id);
      v.task = { kind: this.phase, chain: c, submitted: this.subs[id] != null, idea: this.step === 0 ? this.ideas[id] : null,
        text: pr && pr.kind === 'text' ? pr.text : null, from: pr ? this.name(pr.by) : null, promptIdx: this.step - 1 };
    }
    const show = (c, upto) => ({ owner: this.name(this.chains[c].owner), chain: c,
      entries: this.chains[c].entries.slice(0, upto + 1).map((e, i) => ({ idx: i, kind: e.kind, by: P(e.by), name: this.name(e.by), text: e.text, likes: e.likes.size, liked: e.likes.has(id), mine: e.by === id })) });
    if (this.phase === 'replay') { v.rp = this.rp; v.chain = show(this.rp.chain, this.rp.idx); v.chainsN = this.chains.length; }
    if (this.phase === 'final' && this.chains) v.chains = this.chains.map((_, c) => show(c, this.chains[c].entries.length - 1));
    return v;
  }
}

// ---------------------------------------------------------------- shared: rounds where everyone writes, then votes
class WriteVote extends ParlorGame {
  begin() { this.rounds = this.settings.rounds; this.used = new Set(); this.newRound(); }
  newRound() {
    // anyone here now plays this round, including people who joined late
    for (const id of this.here()) if (!this.roster.includes(id)) this.roster.push(id);
    if (this.active().length < this.mode.min) return this.finish();
    this.round++;
    this.gains = {};
    this.subs = {}; this.picks = {};
    this.setup();
    this.go('write', this.writeMs);
  }
  handle(id, a, v) {
    if (!this.roster.includes(id)) return null;
    if (a === 'write' && this.phase === 'write') {
      const t = clean(v, this.maxLen);
      if (!t) return 'Type something first';
      const err = this.okWrite(id, t);
      if (err) return err;
      this.subs[id] = t;
      this.check();
      return null;
    }
    if (a === 'pick' && this.phase === 'vote') {
      const i = Math.floor(Number(v)), o = this.choices[i];
      if (!o || o.by === id) return null;
      this.picks[id] = i;
      this.check();
      return null;
    }
    return this.handleMore ? this.handleMore(id, a, v) : null;
  }
  okWrite() { return null; }
  check() {
    if (this.phase === 'write' && this.active().every(id => this.subs[id] != null)) { this.toVote(); return true; }
    if (this.phase === 'vote' && this.active().every(id => this.picks[id] != null || !this.choices.some(c => c.by !== id))) { this.score(); this.go('reveal', 11000); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'write') this.toVote();
    else if (this.phase === 'vote') { this.score(); this.go('reveal', 11000); }
    else if (this.phase === 'reveal') this.round >= this.rounds ? this.finish() : this.newRound();
  }
  toVote() {
    this.choices = this.buildChoices();
    if (this.choices.filter(c => c.by).length < 2 && !this.allowFew) { this.score(); return this.go('reveal', 8000); }
    this.go('vote', 30000);
  }
  choicesView(id, reveal) {
    const P = x => this.pub(x);
    return (this.choices || []).map((c, i) => ({ i, text: c.text, mine: c.by === id,
      ...(reveal ? { by: c.by ? P(c.by) : null, name: c.by ? this.name(c.by) : null, truth: !!c.truth, house: !!c.house,
        pickers: Object.keys(this.picks).filter(k => this.picks[k] === i).map(P) } : {}) }));
  }
  view(id) {
    const P = x => this.pub(x), reveal = this.phase === 'reveal';
    return {
      written: Object.keys(this.subs || {}).map(P), pickedN: Object.keys(this.picks || {}).length,
      myText: this.subs && this.subs[id] != null ? this.subs[id] : null, myPick: this.picks && this.picks[id] != null ? this.picks[id] : null,
      choices: this.phase === 'vote' || reveal ? this.choicesView(id, reveal) : null,
      ...this.roundView(id, reveal),
    };
  }
}

// ---------------------------------------------------------------- Fib Finder
class FibFinder extends WriteVote {
  constructor(id, hostId) { super(id, hostId, 'fib'); this.writeMs = 45000; this.maxLen = 40; this.allowFew = true; }
  setup() {
    const fresh = C.FIB_QUESTIONS.filter(q => !this.used.has(q.q));
    this.q = pickOne(fresh.length ? fresh : C.FIB_QUESTIONS);
    this.used.add(this.q.q);
  }
  isTruth(t) { const n = norm(t); return [this.q.a, ...(this.q.alt || [])].some(a => norm(a) === n); }
  okWrite(id, t) {
    if (this.isTruth(t)) return "That's the real answer! Write a fib that sounds true.";
    if (Object.entries(this.subs).some(([k, s]) => k !== id && norm(s) === norm(t))) return 'Someone already wrote that one. Try another!';
    return null;
  }
  buildChoices() {
    const list = [{ text: this.q.a, truth: true }, ...Object.entries(this.subs).map(([by, text]) => ({ by, text }))];
    // too few fibs: add the house's
    for (const d of shuffle(this.q.decoys || [])) if (list.length < 3 && !list.some(c => norm(c.text) === norm(d))) list.push({ text: d, house: true });
    return shuffle(list);
  }
  score() {
    this.gains = {};
    for (const [id, i] of Object.entries(this.picks)) {
      const c = this.choices[i];
      if (!c) continue;
      if (c.truth) this.award(id, 200);
      else if (c.by) this.award(c.by, 100);
    }
  }
  roundView(id, reveal) { return { question: this.q ? this.q.q : null, answer: reveal ? this.q.a : null }; }
}

// ---------------------------------------------------------------- Caption It
class CaptionIt extends WriteVote {
  constructor(id, hostId) { super(id, hostId, 'caption'); this.writeMs = 60000; this.maxLen = 100; this.images = new Map(); }
  addImage(dataUrl, newId) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return { error: 'Add pictures between games' };
    const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!m || !IMAGE_TYPES.includes(m[1])) return { error: 'Use a JPG, PNG, WEBP or GIF picture' };
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > 600000) return { error: 'That picture is too big' };
    if (this.images.size >= 20) return { error: 'Up to 20 pictures' };
    this.images.set(newId, { mime: m[1], buf });
    return { id: newId };
  }
  removeImage(imgId) { if (this.phase === 'lobby' || this.phase === 'final') this.images.delete(String(imgId)); return null; }
  begin() {
    this.deck = [...shuffle([...this.images.keys()]).map(img => ({ img })), ...shuffle(C.CAPTION_SCENES).map(scene => ({ scene }))];
    super.begin();
  }
  setup() { this.pic = this.deck[(this.round - 1) % this.deck.length]; }
  buildChoices() { return shuffle(Object.entries(this.subs).map(([by, text]) => ({ by, text }))); }
  score() {
    this.gains = {};
    const n = {};
    for (const i of Object.values(this.picks)) n[i] = (n[i] || 0) + 1;
    const top = Math.max(0, ...Object.values(n));
    for (const [i, k] of Object.entries(n)) {
      const c = this.choices[i];
      if (!c) continue;
      this.award(c.by, 100 * k + (k === top ? 100 : 0));
      c.best = k === top;
    }
  }
  handleMore(id, a, v) {
    if (id !== this.hostId) return null;
    if (a === 'unimg') return this.removeImage(v);
    return null;
  }
  roundView(id, reveal) {
    return { pic: this.pic || null, images: [...this.images.keys()], best: reveal ? (this.choices || []).map((c, i) => (c.best ? i : -1)).filter(i => i >= 0) : null };
  }
}

// ---------------------------------------------------------------- Hive Mind
// Answers that mean the same thing land in one group: case, accents, "a/the" and plurals are ignored.
const hiveKey = s => {
  let t = String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(a|an|the|some) /, '');
  t = t.split(' ').map(w => (w.length > 3 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && /(ch|sh|x|o)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join('');
  return t;
};
class HiveMind extends WriteVote {
  constructor(id, hostId) { super(id, hostId, 'hive'); this.writeMs = 25000; this.maxLen = 30; }
  setup() {
    const fresh = C.HIVE_PROMPTS.filter(q => !this.used.has(q));
    this.prompt = pickOne(fresh.length ? fresh : C.HIVE_PROMPTS);
    this.used.add(this.prompt);
    this.groups = []; this.applied = false;
  }
  check() {
    if (this.phase === 'write' && this.active().every(id => this.subs[id] != null)) { this.group(); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'write') this.group();
    else if (this.phase === 'reveal') { this.apply(); this.round >= this.rounds ? this.finish() : this.newRound(); }
  }
  group() {
    const groups = [];
    for (const [id, text] of Object.entries(this.subs)) {
      const k = hiveKey(text);
      if (!k) continue;
      let g = groups.find(x => x.key === k) || groups.find(x => k.length >= 5 && x.key.length >= 5 && lev(k, x.key) <= 1);
      if (!g) groups.push(g = { key: k, ids: [], forms: {} });
      g.ids.push(id);
      g.forms[text] = (g.forms[text] || 0) + 1;
    }
    this.groups = groups;
    this.rescore();
    this.go('reveal', 14000);
  }
  // provisional points; they are added to the scores when the reveal ends, so the host can merge groups first
  rescore() {
    this.groups.sort((a, b) => b.ids.length - a.ids.length);
    const top = this.groups[0] ? this.groups[0].ids.length : 0;
    this.gains = {};
    for (const g of this.groups) {
      g.top = top >= 2 && g.ids.length === top;
      for (const id of g.ids) if (g.ids.length >= 2) this.gains[id] = g.top ? 300 : 100;
    }
  }
  apply() {
    if (this.applied) return;
    this.applied = true;
    for (const [id, n] of Object.entries(this.gains)) if (this.players[id]) this.players[id].score += n;
  }
  handleMore(id, a, v) {
    if (a === 'merge' && id === this.hostId && this.phase === 'reveal' && v && typeof v === 'object') {
      const A = this.groups[Math.floor(Number(v.a))], B = this.groups[Math.floor(Number(v.b))];
      if (!A || !B || A === B) return null;
      A.ids.push(...B.ids);
      for (const [f, n] of Object.entries(B.forms)) A.forms[f] = (A.forms[f] || 0) + n;
      this.groups = this.groups.filter(g => g !== B);
      this.rescore();
      this.deadline = Math.max(this.deadline, this.clock() + 8000);
      return null;
    }
    return null;
  }
  view(id) {
    const P = x => this.pub(x);
    const label = g => Object.entries(g.forms).sort((a, b) => b[1] - a[1])[0][0];
    return {
      prompt: this.prompt || null, written: Object.keys(this.subs || {}).map(P), myText: this.subs && this.subs[id] != null ? this.subs[id] : null,
      groups: this.phase === 'reveal' ? this.groups.map((g, i) => ({ i, label: label(g), n: g.ids.length, top: g.top, ids: g.ids.map(P), names: g.ids.map(x => this.name(x)) })) : null,
    };
  }
}

// ---------------------------------------------------------------- Who Said That?
class WhoSaidThat extends ParlorGame {
  constructor(id, hostId) { super(id, hostId, 'whosaid'); }
  begin() {
    const qs = shuffle(C.WHO_QUESTIONS);
    let k = 0;
    this.asks = {};
    for (const id of this.roster) this.asks[id] = Array.from({ length: this.settings.perPlayer }, () => qs[k++ % qs.length]);
    this.answers = {};
    this.round = 0; this.rounds = 0;
    this.go('answer', 50000 + 30000 * this.settings.perPlayer);
  }
  handle(id, a, v) {
    if (!this.roster.includes(id)) return null;
    if (a === 'answers' && this.phase === 'answer' && Array.isArray(v)) {
      const list = this.asks[id].map((_, i) => clean(v[i], 80));
      if (!list.some(Boolean)) return 'Answer at least one question';
      this.answers[id] = list;
      this.check();
      return null;
    }
    if (a === 'guess' && this.phase === 'guess') {
      const t = this.byPub(v), it = this.items[this.idx];
      if (!t || id === it.by || !this.roster.includes(t)) return null;
      this.guesses[id] = t;
      this.check();
      return null;
    }
    return null;
  }
  // answers shown in turn, spread evenly over the players
  buildItems() {
    const per = this.roster.map(id => shuffle((this.answers[id] || []).map((text, i) => ({ by: id, q: this.asks[id][i], text })).filter(x => x.text)));
    const items = [];
    for (let r = 0; per.some(l => l.length > r); r++) items.push(...shuffle(per.map(l => l[r]).filter(Boolean)));
    const cap = this.settings.items === 'all' ? items.length : this.settings.items;
    this.items = items.slice(0, cap);
    this.rounds = this.items.length;
    this.idx = -1;
    this.nextItem();
  }
  nextItem() {
    this.idx++;
    this.round = this.idx + 1;
    if (this.idx >= this.items.length) return this.finish();
    this.guesses = {};
    this.gains = {};
    this.go('guess', 22000);
  }
  guessers() { return this.active().filter(id => id !== this.items[this.idx].by); }
  check() {
    if (this.phase === 'answer' && this.active().every(id => this.answers[id])) { this.buildItems(); return true; }
    if (this.phase === 'guess' && this.guessers().every(id => this.guesses[id])) { this.score(); return true; }
    return false;
  }
  timeout() {
    if (this.phase === 'answer') this.buildItems();
    else if (this.phase === 'guess') this.score();
    else if (this.phase === 'reveal') this.nextItem();
  }
  score() {
    const it = this.items[this.idx];
    this.gains = {};
    for (const id of this.guessers()) {
      if (this.guesses[id] === it.by) this.award(id, 100);
      else if (this.guesses[id]) this.award(it.by, 50);
    }
    this.go('reveal', 7000);
  }
  view(id) {
    const P = x => this.pub(x), it = this.items && this.items[this.idx];
    const v = { answered: Object.keys(this.answers || {}).map(P) };
    if (this.phase === 'answer' && this.roster.includes(id)) v.asks = this.asks[id], v.mine = this.answers[id] || null;
    if (it && (this.phase === 'guess' || this.phase === 'reveal')) {
      v.item = { q: it.q, text: it.text, mine: it.by === id };
      v.guessedN = Object.keys(this.guesses).length; // who has guessed would give the author away
      v.myGuess = this.guesses[id] ? P(this.guesses[id]) : null;
      if (this.phase === 'reveal') v.item.by = P(it.by), v.item.name = this.name(it.by), v.guesses = Object.entries(this.guesses).map(([a, b]) => [P(a), P(b)]);
    }
    return v;
  }
}

const CLASSES = { oddone: OddOneOut, telephone: DrawAndPass, fib: FibFinder, caption: CaptionIt, hive: HiveMind, whosaid: WhoSaidThat };
const makeParlor = (type, id, hostId) => new CLASSES[type](id, hostId);

module.exports = { ParlorGame, MODES, CLASSES, makeParlor, hiveKey, cleanDrawing, shuffle, pickOne, clean };
