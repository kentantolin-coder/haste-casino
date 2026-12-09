// Liar's Dice: up to 8 players at the table (others watch), each with hidden dice.
// On your turn raise the bid ("at least N dice show face F") or call the last bid a lie.
// Ones are wild by default. Lose a challenge and you lose a die; the last player with dice wins.
const crypto = require('crypto');

const SEATS = 8, MAX_PLAYERS = 30;
const REVEAL_MS = 7000;
const BOT_NAMES = ['Dicey', 'Snake Eyes', 'Lucky', 'Boxcar', 'Pip', 'Rolly', 'Bluffy', 'Sixer', 'Ace', 'Jinx'];
const LINES = {
  lyra: { open: 'Dice are rolled. Keep them hidden!', liar: ['Liar? Let\'s see those dice…', 'Bold call. Reveal!'], spot: 'Spot on? That takes nerve. Reveal!', lose: n => `${n} loses a die.`, out: n => `${n} is out of dice.`, win: n => `${n} wins the table!` },
  raprap: { open: 'Shake, shake, roll! No peeking.', liar: ['Ooh, somebody smells a lie!', 'Liar called! Lift the cups!'], spot: 'Spot on! Exactly that many? We\'ll see!', lose: n => `Ouch, ${n} drops a die.`, out: n => `${n} has no dice left. Out!`, win: n => `${n} takes the whole table!` },
};
const roll = n => Array.from({ length: n }, () => crypto.randomInt(6) + 1);

class DiceGame {
  constructor(id, hostId, opts = {}) {
    this.id = id; this.hostId = hostId; this.type = 'dice';
    this.title = "Liar's Dice";
    this.settings = { dice: 5, wild: true, spot: true, turnTime: 30, dealer: opts.dealer === 'raprap' ? 'raprap' : 'lyra', maxPlayers: MAX_PLAYERS };
    this.players = {};
    this.phase = 'lobby'; // lobby | bid | reveal | final
    this.order = [];      // seated ids, in seat order
    this.turn = null; this.bid = null; this.bids = [];
    this.last = null; this.outOrder = [];
    this.msgs = []; this.msgN = 0;
    this.deadline = 0; this.botAt = 0;
    this.round = 0; this.gameNo = 0; this.result = null; this.botSkill = 'normal';
    this.clock = () => Date.now();
  }
  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  say(text, who = 'dealer') { this.msgs.push({ n: ++this.msgN, who, text }); if (this.msgs.length > 40) this.msgs.shift(); }
  line(k, ...a) { const L = LINES[this.settings.dealer][k]; return typeof L === 'function' ? L(...a) : Array.isArray(L) ? L[crypto.randomInt(L.length)] : L; }
  name(id) { return this.players[id] ? this.players[id].name : 'Someone'; }
  seated() { return Object.values(this.players).filter(p => p.seated); }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    if (Object.keys(this.players).length >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} players max)`;
    const seat = this.phase === 'lobby' || this.phase === 'final' ? this.seated().length < SEATS : false;
    this.players[id] = { id, name, connected: true, seated: seat, dice: [], count: 0, out: false, bot: false };
    return null;
  }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    this.forfeit(id);
    delete this.players[id];
    return null;
  }
  // a player who leaves mid-game drops out (their dice are gone)
  forfeit(id) {
    const p = this.players[id];
    if (!p || this.phase === 'lobby' || this.phase === 'final' || !this.order.includes(id) || p.out) return;
    p.count = 0; p.dice = []; p.out = true; this.outOrder.push(id);
    this.say(this.line('out', p.name));
    if (this.alive().length <= 1) return this.finish();
    if (this.turn === id) { this.bid = null; this.bids = []; this.setTurn(this.nextAlive(id)); }
  }
  sit(id, on) {
    const p = this.players[id];
    if (!p || p.bot || (this.phase !== 'lobby' && this.phase !== 'final')) return null;
    if (on && !p.seated && this.seated().length >= SEATS) return 'The table is full (8 seats). You can watch.';
    p.seated = !!on;
    return null;
  }
  addBots(n) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Add bots between games';
    n = Math.max(1, Math.min(SEATS, Math.floor(Number(n)) || 1));
    const taken = new Set(Object.values(this.players).map(p => p.name));
    for (let i = 0; i < n && this.seated().length < SEATS; i++) {
      const base = BOT_NAMES.find(b => !taken.has('🤖 ' + b)) || 'Bot ' + crypto.randomInt(100);
      const id = 'bot:' + crypto.randomBytes(6).toString('hex');
      taken.add('🤖 ' + base);
      this.players[id] = { id, name: '🤖 ' + base, connected: true, seated: true, dice: [], count: 0, out: false, bot: true };
    }
    return null;
  }
  removeBots() {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Remove bots between games';
    for (const p of Object.values(this.players)) if (p.bot) delete this.players[p.id];
    return null;
  }
  setBotSkill(s) { if (['easy', 'normal', 'hard'].includes(s)) this.botSkill = s; }
  setSettings({ dice, wild, spot, turnTime, dealer } = {}) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Change the rules when this game ends';
    if ([3, 4, 5, 6].includes(Number(dice))) this.settings.dice = Number(dice);
    if (wild != null) this.settings.wild = wild === true || wild === 'true';
    if (spot != null) this.settings.spot = spot === true || spot === 'true';
    if ([20, 30, 45].includes(Number(turnTime))) this.settings.turnTime = Number(turnTime);
    if (dealer === 'lyra' || dealer === 'raprap') this.settings.dealer = dealer;
    return null;
  }

  alive() { return this.order.filter(id => this.players[id] && !this.players[id].out); }
  total() { return this.alive().reduce((s, id) => s + this.players[id].count, 0); }
  nextAlive(id) {
    const n = this.order.length;
    let i = this.order.indexOf(id);
    for (let k = 0; k < n; k++) { i = (i + 1) % n; const q = this.players[this.order[i]]; if (q && !q.out) return q.id; }
    return null;
  }
  start() {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'A game is already running';
    const seats = this.seated().filter(p => p.connected || p.bot);
    if (seats.length < 2) return 'You need at least 2 players at the table (add a bot?)';
    for (const p of Object.values(this.players)) Object.assign(p, { dice: [], count: 0, out: false });
    this.order = seats.map(p => p.id);
    for (let i = this.order.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [this.order[i], this.order[j]] = [this.order[j], this.order[i]]; }
    for (const id of this.order) this.players[id].count = this.settings.dice;
    this.outOrder = []; this.result = null; this.gameNo++; this.round = 0; this.msgs = [];
    this.newRound(this.order[crypto.randomInt(this.order.length)]);
    return null;
  }
  newRound(starter) {
    this.round++;
    for (const id of this.alive()) this.players[id].dice = roll(this.players[id].count).sort();
    this.bid = null; this.bids = []; this.last = null;
    this.say(this.line('open'));
    this.phase = 'bid';
    this.setTurn(starter && !this.players[starter]?.out ? starter : this.nextAlive(starter));
  }
  setTurn(id) {
    this.turn = id;
    this.deadline = this.clock() + this.settings.turnTime * 1000;
    const p = this.players[id];
    this.botAt = p && p.bot ? this.clock() + 1100 + crypto.randomInt(1600) : 0;
  }
  higher(n, f) {
    if (!this.bid) return true;
    return n > this.bid.n || (n === this.bid.n && f > this.bid.f);
  }
  act(id, a, v) {
    if (this.phase !== 'bid' || id !== this.turn) return null;
    if (a === 'bid') {
      const n = Math.floor(Number(v && v.n)), f = Math.floor(Number(v && v.f));
      if (!(f >= 1 && f <= 6) || !(n >= 1)) return 'Pick a number of dice and a face';
      if (this.settings.wild && f === 1) return 'Ones are wild, so you cannot bid on ones';
      if (n > this.total()) return `There are only ${this.total()} dice on the table`;
      if (!this.higher(n, f)) return 'Raise the bid: more dice, or the same number of a higher face';
      this.bid = { n, f, by: id };
      this.bids.push({ n, f, by: id });
      this.setTurn(this.nextAlive(id));
      return null;
    }
    if ((a === 'liar' || (a === 'spot' && this.settings.spot)) && this.bid) return this.challenge(id, a);
    return null;
  }
  count(f) {
    let n = 0;
    for (const id of this.alive()) for (const d of this.players[id].dice) if (d === f || (this.settings.wild && d === 1)) n++;
    return n;
  }
  challenge(caller, kind) {
    const bid = this.bid, have = this.count(bid.f);
    let loser = null, gainer = null;
    if (kind === 'liar') loser = have >= bid.n ? caller : bid.by;
    else if (have === bid.n) { loser = bid.by; if (this.players[caller].count < this.settings.dice) gainer = caller; }
    else loser = caller;
    this.say(kind === 'spot' ? this.line('spot') : this.line('liar'));
    this.say(`${this.name(caller)} called ${kind === 'spot' ? '"spot on"' : '"liar"'} on ${bid.n} × ${bid.f}. There ${have === 1 ? 'is' : 'are'} ${have}.`, 'log');
    this.last = { kind, bid: { ...bid }, caller, have, loser, gainer, dice: Object.fromEntries(this.alive().map(id => [id, [...this.players[id].dice]])) };
    this.players[loser].count--;
    if (gainer) this.players[gainer].count++;
    this.say(this.line('lose', this.name(loser)));
    if (this.players[loser].count <= 0) {
      this.players[loser].out = true; this.players[loser].dice = [];
      this.outOrder.push(loser);
      this.say(this.line('out', this.name(loser)));
    }
    this.phase = 'reveal';
    this.turn = null;
    this.deadline = this.clock() + REVEAL_MS;
    return null;
  }
  finish() {
    const alive = this.alive();
    const order = [...alive, ...[...this.outOrder].reverse()].filter(id => this.players[id]);
    const n = order.length;
    const rows = order.map((id, i) => ({ id, name: this.players[id].name, place: i + 1, score: n - 1 - i, bot: this.players[id].bot }));
    this.result = { id: `${this.id}:${this.gameNo}`, standings: rows, winners: rows.length ? [rows[0].id] : [], played: this.round };
    if (rows[0]) this.say(this.line('win', rows[0].name));
    this.phase = 'final'; this.turn = null; this.deadline = 0;
  }
  // Bots never count toward the Hall of Fame: rank the people among themselves.
  rankedResult() {
    const people = this.result.standings.filter(s => !s.bot);
    const rows = people.map((s, i) => ({ id: s.id, name: s.name, place: i + 1, score: people.length - 1 - i }));
    return { ...this.result, standings: rows, winners: rows.length && this.result.winners[0] === rows[0].id ? [rows[0].id] : [] };
  }

  // ----- bots (and players whose time runs out) -----
  decide(id) {
    const me = this.players[id], wild = this.settings.wild, total = this.total(), unknown = total - me.dice.length;
    const noise = { easy: 1.6, normal: 0.9, hard: 0.4 }[this.botSkill];
    const p = f => (wild && f !== 1 ? 2 / 6 : 1 / 6);
    const mine = f => me.dice.filter(d => d === f || (wild && d === 1 && f !== 1)).length;
    const expect = f => mine(f) + unknown * p(f);
    const jitter = () => (Math.random() - 0.5) * 2 * noise;
    const faces = wild ? [2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
    if (this.bid) {
      const e = expect(this.bid.f);
      if (this.settings.spot && Math.abs(this.bid.n - e) < 0.35 && Math.random() < 0.15) return { a: 'spot' };
      if (this.bid.n > e + 1.1 + jitter()) return { a: 'liar' };
    }
    let best = null;
    for (const f of faces) {
      let n = !this.bid ? Math.max(1, Math.floor(expect(f) * 0.7)) : f > this.bid.f ? this.bid.n : this.bid.n + 1;
      if (n > total) continue;
      const margin = expect(f) - n + jitter() * 0.6;
      if (!best || margin > best.margin) best = { n, f, margin };
    }
    if (!best || (this.bid && best.margin < -1.2)) return this.bid ? { a: 'liar' } : { a: 'bid', n: 1, f: faces[0] };
    return { a: 'bid', n: best.n, f: best.f };
  }
  autoPlay(id) {
    const d = this.decide(id);
    const r = this.act(id, d.a, d);
    if (r && this.bid) this.act(id, 'liar');
  }
  tick() {
    const now = this.clock();
    if (this.phase === 'bid') {
      const p = this.players[this.turn];
      if (!p) { this.setTurn(this.nextAlive(this.turn)); return true; }
      if ((p.bot && this.botAt && now >= this.botAt) || now >= this.deadline || (!p.bot && !p.connected && now >= this.deadline - this.settings.turnTime * 1000 + 3000)) {
        if (!p.bot && now >= this.deadline) this.say(`${p.name} ran out of time.`, 'log');
        this.autoPlay(this.turn);
        return true;
      }
    }
    if (this.phase === 'reveal' && now >= this.deadline) {
      if (this.alive().length <= 1) this.finish();
      else this.newRound(this.last.loser);
      return true;
    }
    return false;
  }

  viewFor(id) {
    const P = x => this.pub(x), me = this.players[id], show = this.phase === 'reveal' && this.last;
    const seats = (this.phase === 'lobby' ? this.seated().map(p => p.id) : this.order).filter(x => this.players[x]).map(x => {
      const p = this.players[x];
      return { id: P(x), name: p.name, bot: p.bot, connected: p.connected, count: p.count, out: p.out, turn: x === this.turn,
        dice: x === id ? p.dice : show ? (this.last.dice[x] || []) : null };
    });
    const v = {
      kind: 'dice', type: 'dice', id: this.id, title: this.title, phase: this.phase, isHost: id === this.hostId, settings: { ...this.settings }, botSkill: this.botSkill,
      serverTime: this.clock(), deadline: this.deadline || null, round: this.round, total: this.order.length ? this.total() : 0, seatsMax: SEATS,
      turn: this.turn ? P(this.turn) : null, bid: this.bid ? { n: this.bid.n, f: this.bid.f, by: P(this.bid.by) } : null,
      bids: this.bids.map(b => ({ n: b.n, f: b.f, by: P(b.by) })), seats,
      players: Object.values(this.players).map(p => ({ id: P(p.id), name: p.name, connected: p.connected, seated: p.seated, bot: p.bot, playing: this.order.includes(p.id) })),
      msgs: this.msgs.map(m => ({ ...m })),
    };
    if (show) v.last = { kind: this.last.kind, bid: { ...this.last.bid, by: P(this.last.bid.by) }, caller: P(this.last.caller), have: this.last.have, loser: P(this.last.loser), gainer: this.last.gainer ? P(this.last.gainer) : null };
    if (me) v.me = { id: P(id), name: me.name, seated: me.seated, playing: this.order.includes(id) && !me.out && this.phase !== 'lobby', dice: me.dice, count: me.count };
    if (this.result) v.result = { ...this.result, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id) })) };
    return v;
  }
}

module.exports = { DiceGame, SEATS, LINES };
