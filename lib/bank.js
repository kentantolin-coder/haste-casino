// House-banked card games: Lucky 9, Blackjack, Baccarat.
// Players bet against the dealer. Like the poker engine, everything is plain data and
// time-based steps are stored as deadlines and run by tick().
const crypto = require('crypto');

const NUM_SEATS = 7;
const GAMES = {
  lucky9: { name: 'Lucky 9', decks: 1 },
  blackjack: { name: 'Blackjack', decks: 6 },
  baccarat: { name: 'Baccarat', decks: 8 }
};

function makeShoe(decks) {
  const d = [];
  for (let k = 0; k < decks; k++) for (const s of 'cdhs') for (const r of '23456789TJQKA') d.push(r + s);
  for (let i = d.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// ---- card values ----
const baccVal = c => (c[0] === 'A' ? 1 : 'TJQK'.includes(c[0]) ? 0 : +c[0]);      // Lucky 9 & Baccarat
const points = cards => cards.reduce((a, c) => a + baccVal(c), 0) % 10;
const bjVal = c => (c[0] === 'A' ? 11 : 'TJQK'.includes(c[0]) ? 10 : +c[0]);
function bjTotal(cards) {
  let t = 0, aces = 0;
  for (const c of cards) { t += bjVal(c); if (c[0] === 'A') aces++; }
  while (t > 21 && aces) { t -= 10; aces--; }
  return { total: t, soft: aces > 0 };
}
const isBlackjack = h => h.cards.length === 2 && !h.split && bjTotal(h.cards).total === 21;

class BankTable {
  constructor(id, hostId, type, opts = {}) {
    if (!GAMES[type]) throw new Error('unknown game ' + type);
    this.id = id;
    this.hostId = hostId;
    this.type = type;
    const minBet = opts.minBet || 10;
    this.settings = {
      minBet, maxBet: Math.max(opts.maxBet || minBet * 50, minBet), startingStack: opts.startingStack || minBet * 100,
      dealer: opts.dealer === 'raprap' ? 'raprap' : 'lyra', betTime: 15, turnTime: 20
    };
    this.seats = Array(NUM_SEATS).fill(null);
    this.players = {};
    this.ledger = {};
    this.log = [];
    this.chat = [];
    this.phase = 'betting';      // betting -> playing -> dealer -> settled -> betting
    this.bets = {};              // seat -> amount (baccarat: { player, banker, tie })
    this.ready = {};
    this.betDeadline = 0;
    this.round = null;
    this.roundNumber = 0;
    this.shoe = [];
    this.history = [];           // baccarat road / recent results
    this.pending = null;
    this.settled = null;         // { id, unit, deltas } for the ranking system
    this.speech = null;
    this.clock = () => Date.now();
  }

  // ---------- shared table plumbing ----------
  addLog(msg) { this.log.push({ t: this.clock(), msg }); if (this.log.length > 300) this.log.shift(); }
  addChat(name, msg) { this.chat.push({ t: this.clock(), name, msg: String(msg).slice(0, 300) }); if (this.chat.length > 100) this.chat.shift(); }
  say(text) { this.speech = { n: (this.speech ? this.speech.n : 0) + 1, text }; }
  get dealerName() { return this.settings.dealer === 'raprap' ? 'Raprap' : 'Lyra'; }

  join(id, name) {
    if (!this.players[id]) this.players[id] = { id, name, seat: -1, stack: 0, connected: true };
    else if (name) this.players[id].name = name;
    this.players[id].connected = true;
  }

  addBuyIn(p, amt) {
    const l = this.ledger[p.id] || (this.ledger[p.id] = { name: p.name, buyIn: 0, cashOut: 0 });
    l.name = p.name; l.buyIn += amt;
  }

  inRound(p) { return !!(this.round && p.seat >= 0 && this.round.seats[p.seat]); }

  sit(id, seat, buyIn) {
    const p = this.players[id];
    if (!p) return 'Unknown player';
    if (p.seat >= 0) return 'Already seated';
    if (!(seat >= 0 && seat < NUM_SEATS) || this.seats[seat]) return 'Seat taken';
    buyIn = Math.floor(Number(buyIn) || this.settings.startingStack);
    if (buyIn <= 0 || buyIn > 1e9) return 'Invalid buy-in';
    p.seat = seat; p.stack = buyIn; p.sittingOut = false; p.idleRounds = 0;
    this.addBuyIn(p, buyIn);
    this.seats[seat] = id;
    this.addLog(`${p.name} sat in seat ${seat + 1} with ${buyIn}`);
    return null;
  }

  rebuy(id, amt) {
    const p = this.players[id];
    if (!p || p.seat < 0) return 'Not seated';
    if (this.inRound(p)) return 'Wait until this round ends';
    amt = Math.floor(Number(amt) || this.settings.startingStack);
    if (amt <= 0 || amt > 1e9) return 'Invalid amount';
    p.stack += amt; this.addBuyIn(p, amt);
    this.addLog(`${p.name} added ${amt} chips`);
    return null;
  }

  stand(id) {
    const p = this.players[id];
    if (!p || p.seat < 0) return 'Not seated';
    if (this.inRound(p)) {
      p.leaveAfterRound = true;
      if (this.round.toAct === p.seat) this.act(id, 'stand');
      return null;
    }
    this.removeFromSeat(p);
    return null;
  }

  removeFromSeat(p) {
    if (p.seat < 0) return;
    delete this.bets[p.seat]; delete this.ready[p.seat];
    this.seats[p.seat] = null;
    const l = this.ledger[p.id]; if (l) l.cashOut += p.stack;
    this.addLog(`${p.name} stood up with ${p.stack}`);
    p.seat = -1; p.stack = 0; p.leaveAfterRound = false;
    this.checkAllReady();
  }

  setSittingOut(id, val) {
    const p = this.players[id];
    if (!p || p.seat < 0) return;
    p.sittingOut = !!val; p.idleRounds = 0;
    if (val) { delete this.bets[p.seat]; delete this.ready[p.seat]; }
    this.checkAllReady();
  }

  // Bank games run continuously; start/pause exist so the host UI matches poker.
  start() {
    this.paused = false;
    if (this.phase === 'betting' && Object.keys(this.bets).length && !this.betDeadline) {
      this.betDeadline = this.clock() + this.settings.betTime * 1000;
      this.pending = { kind: 'deal', at: this.betDeadline };
    }
  }
  pause() { this.paused = true; this.addLog('Dealing will pause after this round'); }

  // ---------- betting ----------
  betTotal(seat) {
    const b = this.bets[seat];
    if (!b) return 0;
    return typeof b === 'number' ? b : (b.player || 0) + (b.banker || 0) + (b.tie || 0);
  }

  // amount: a number, or for baccarat { player, banker, tie }
  bet(id, amount) {
    const p = this.players[id];
    if (!p || p.seat < 0) return 'Sit down first';
    if (this.phase !== 'betting') return 'Betting is closed';
    if (p.sittingOut) return "You're sitting out";
    const { minBet, maxBet } = this.settings;
    let b;
    if (this.type === 'baccarat') {
      b = {};
      for (const spot of ['player', 'banker', 'tie']) {
        const v = Math.floor(Number(amount && amount[spot]) || 0);
        if (v < 0) return 'Invalid bet';
        if (v && (v < minBet || v > maxBet)) return `Each bet must be ${minBet}–${maxBet}`;
        if (v) b[spot] = v;
      }
      if (!Object.keys(b).length) b = null;
    } else {
      const v = Math.floor(Number(amount) || 0);
      if (v && (v < minBet || v > maxBet)) return `Bet must be ${minBet}–${maxBet}`;
      b = v || null;
    }
    if (!b) { delete this.bets[p.seat]; delete this.ready[p.seat]; this.checkAllReady(); return null; }
    this.bets[p.seat] = b;
    if (this.betTotal(p.seat) > p.stack) { delete this.bets[p.seat]; return 'Not enough chips'; }
    if (!this.betDeadline && !this.paused) {
      this.betDeadline = this.clock() + this.settings.betTime * 1000;
      this.pending = { kind: 'deal', at: this.betDeadline };
    }
    return null;
  }

  setReady(id) {
    const p = this.players[id];
    if (!p || p.seat < 0 || this.phase !== 'betting') return null;
    if (!this.bets[p.seat]) return 'Place a bet first';
    this.ready[p.seat] = true;
    this.checkAllReady();
    return null;
  }

  // Deal early once everyone who can bet has bet and pressed Deal.
  checkAllReady() {
    if (this.phase !== 'betting' || this.paused) return;
    const active = this.seats.map((id, s) => [id && this.players[id], s])
      .filter(([p]) => p && !p.sittingOut && p.stack >= this.settings.minBet);
    const bettors = active.filter(([, s]) => this.bets[s]);
    if (!bettors.length) { this.betDeadline = 0; this.pending = null; return; }
    if (bettors.length === active.length && bettors.every(([, s]) => this.ready[s])) {
      const at = this.clock() + 500;
      if (!this.pending || this.pending.at > at) this.pending = { kind: 'deal', at };
    }
  }

  draw() {
    if (this.shoe.length < 15) { this.shoe = makeShoe(GAMES[this.type].decks); this.addLog('New shoe shuffled'); }
    return this.shoe.pop();
  }

  deal() {
    if (this.phase !== 'betting') return;
    const seats = {};
    for (let s = 0; s < NUM_SEATS; s++) {
      const p = this.seats[s] && this.players[this.seats[s]];
      if (!p) continue;
      const amt = this.betTotal(s);
      if (!amt || amt > p.stack || p.sittingOut) {
        p.idleRounds = (p.idleRounds || 0) + 1;
        continue;
      }
      p.idleRounds = 0;
      p.stack -= amt;
      seats[s] = { bet: this.bets[s], staked: amt };
    }
    this.betDeadline = 0;
    if (!Object.keys(seats).length) { this.bets = {}; this.ready = {}; return; }
    this.roundNumber++;
    if (this.shoe.length < this.reshuffleAt()) this.shoe = makeShoe(GAMES[this.type].decks);
    this.round = { n: this.roundNumber, seats, dealer: { cards: [], hidden: 0 }, toAct: -1, turnDeadline: 0, stage: 0 };
    this.addLog(`-- Round #${this.roundNumber} --`);
    this.lastBets = { ...this.bets };
    this.bets = {}; this.ready = {};
    this.phase = 'playing';
    this.rules().deal(this);
  }

  reshuffleAt() { return { lucky9: 30, blackjack: 78, baccarat: 104 }[this.type]; }
  rules() { return RULES[this.type]; }

  // ---------- turns ----------
  nextToAct(fromSeat) {
    const r = this.round;
    for (let s = fromSeat + 1; s < NUM_SEATS; s++) {
      const rs = r.seats[s];
      if (rs && this.rules().needsAction(this, rs)) return s;
    }
    return -1;
  }

  startTurns() {
    const r = this.round;
    r.toAct = this.nextToAct(-1);
    if (r.toAct < 0) return this.startDealer();
    this.phase = 'playing';
    r.turnDeadline = this.clock() + this.settings.turnTime * 1000;
    const p = this.players[this.seats[r.toAct]];
    if (p.leaveAfterRound) this.act(p.id, 'stand');
  }

  advanceTurn() {
    const r = this.round;
    const rs = r.seats[r.toAct];
    if (rs && this.rules().needsAction(this, rs)) { r.turnDeadline = this.clock() + this.settings.turnTime * 1000; return; }
    r.toAct = this.nextToAct(r.toAct);
    if (r.toAct < 0) return this.startDealer();
    r.turnDeadline = this.clock() + this.settings.turnTime * 1000;
    const p = this.players[this.seats[r.toAct]];
    if (p.leaveAfterRound) this.act(p.id, 'stand');
  }

  legalActions(id) {
    const p = this.players[id];
    const r = this.round;
    if (!p || !r || this.phase !== 'playing' || r.toAct < 0 || p.seat !== r.toAct) return null;
    return this.rules().legal(this, r.seats[p.seat], p);
  }

  act(id, action) {
    const legal = this.legalActions(id);
    if (!legal) return 'Not your turn';
    if (!legal.includes(action)) return 'You can’t do that now';
    const p = this.players[id];
    this.rules().act(this, this.round.seats[p.seat], p, action);
    this.advanceTurn();
    return null;
  }

  startDealer() {
    const r = this.round;
    r.toAct = -1; r.turnDeadline = 0;
    this.phase = 'dealer';
    this.pending = { kind: 'dealer', at: this.clock() + 700 };
  }

  dealerStep() {
    const done = this.rules().dealerStep(this);
    if (done) this.settle();
    else this.pending = { kind: 'dealer', at: this.clock() + 900 };
  }

  settle() {
    const r = this.round;
    const deltas = [];
    for (const [s, rs] of Object.entries(r.seats)) {
      const p = this.players[this.seats[s]];
      const { payout, label } = this.rules().payout(this, rs);
      rs.payout = payout;
      rs.delta = payout - rs.staked;
      rs.label = label;
      if (p) {
        p.stack += payout;
        deltas.push({ id: p.id, name: p.name, delta: rs.delta });
        this.addLog(`${p.name}: ${label} (${rs.delta >= 0 ? '+' : ''}${rs.delta})`);
      }
    }
    this.settled = { id: this.roundNumber, unit: this.settings.minBet, deltas };
    const best = deltas.filter(d => d.delta > 0).sort((a, b) => b.delta - a.delta)[0];
    if (best) this.say(`${best.name} wins ${best.delta}! 🔥`);
    this.phase = 'settled';
    this.pending = { kind: 'clear', at: this.clock() + 4500 };
  }

  clearRound() {
    this.round = null;
    if (this.type === 'lucky9') this.shoe = []; // fresh deck every round
    this.phase = 'betting';
    for (const p of Object.values(this.players)) {
      if (p.leaveAfterRound) this.removeFromSeat(p);
      else if (p.seat >= 0 && p.idleRounds >= 6) { p.sittingOut = true; p.idleRounds = 0; this.addLog(`${p.name} is now sitting out`); }
    }
    if (!this.paused) this.say(this.type === 'baccarat' ? 'Player, Banker or Tie? Place your bets!' : 'Place your bets!');
  }

  // ---------- time ----------
  tick() {
    const now = this.clock();
    let changed = false;
    for (let guard = 0; guard < 100; guard++) {
      if (this.pending && now >= this.pending.at) {
        const kind = this.pending.kind;
        this.pending = null;
        if (kind === 'deal') this.deal();
        else if (kind === 'dealer') this.dealerStep();
        else if (kind === 'clear') this.clearRound();
        changed = true;
        continue;
      }
      const r = this.round;
      if (r && this.phase === 'playing' && r.toAct >= 0 && r.turnDeadline && now >= r.turnDeadline) {
        const p = this.players[this.seats[r.toAct]];
        this.act(p.id, 'stand');
        changed = true;
        continue;
      }
      break;
    }
    return changed;
  }

  nextDeadline() {
    const r = this.round;
    const ds = [this.pending ? this.pending.at : 0, r && this.phase === 'playing' ? r.turnDeadline : 0].filter(Boolean);
    return ds.length ? Math.min(...ds) : 0;
  }

  toJSON() { const { clock, ...d } = this; return d; }
  static fromJSON(d) { const g = new BankTable(d.id, d.hostId, d.type); Object.assign(g, d); return g; }

  // ---------- view ----------
  viewFor(viewerId) {
    const r = this.round;
    const rules = this.rules();
    const seats = this.seats.map((id, i) => {
      if (!id) return null;
      const p = this.players[id];
      const rs = r && r.seats[i];
      return {
        seat: i, id: p.id, name: p.name, stack: p.stack, sittingOut: !!p.sittingOut, connected: p.connected !== false,
        isHost: p.id === this.hostId, bet: rs ? rs.bet : (this.bets[i] || null), staked: rs ? rs.staked : this.betTotal(i),
        ready: !!this.ready[i], inRound: !!rs,
        hands: rs ? rules.handsView(this, rs) : [], active: rs ? (rs.active || 0) : 0,
        result: rs && this.phase === 'settled' ? { delta: rs.delta, label: rs.label, payout: rs.payout } : null
      };
    });
    const me = this.players[viewerId];
    return {
      id: this.id, kind: 'bank', type: this.type, gameName: GAMES[this.type].name, settings: this.settings,
      hostId: this.hostId, isHost: viewerId === this.hostId, paused: !!this.paused,
      phase: this.phase, roundNumber: this.roundNumber, betDeadline: this.betDeadline,
      toAct: r ? r.toAct : -1, turnDeadline: r ? r.turnDeadline : 0,
      seats, dealer: r ? rules.dealerView(this, r) : null, extra: r && rules.extraView ? rules.extraView(this, r) : null,
      history: this.history.slice(-40), lastBets: me && me.seat >= 0 && this.lastBets ? this.lastBets[me.seat] || null : null,
      me: me ? { id: me.id, name: me.name, seat: me.seat, legal: this.legalActions(viewerId), sittingOut: !!me.sittingOut } : null,
      ledger: this.ledgerView(), log: this.log.slice(-80), chat: this.chat.slice(-60),
      speech: this.speech, dealerName: this.dealerName, nextAt: this.nextDeadline(), serverTime: this.clock()
    };
  }

  ledgerView() {
    return Object.entries(this.ledger).map(([id, l]) => {
      const p = this.players[id];
      const rs = p && p.seat >= 0 && this.round && this.phase !== 'settled' ? this.round.seats[p.seat] : null;
      const current = p && p.seat >= 0 ? p.stack + (rs ? rs.staked : 0) : 0;
      return { name: l.name, buyIn: l.buyIn, cashOut: l.cashOut, stack: current, net: l.cashOut + current - l.buyIn };
    });
  }
}

// =====================================================================
const RULES = {};

// ---- Lucky 9: closest to 9 wins. Natural 9 (first two cards) pays 2:1. Banker draws on 5 or less.
RULES.lucky9 = {
  deal(g) {
    const r = g.round;
    for (let k = 0; k < 2; k++) {
      for (const rs of Object.values(r.seats)) (rs.cards || (rs.cards = [])).push(g.draw());
      r.dealer.cards.push(g.draw());
    }
    r.dealer.hidden = 2;
    for (const rs of Object.values(r.seats)) rs.natural = points(rs.cards) === 9;
    r.dealer.natural = points(r.dealer.cards) === 9;
    g.say('Cards are out. Draw or stay?');
    if (r.dealer.natural) return g.startDealer();
    g.startTurns();
  },
  needsAction: (g, rs) => !rs.done && !rs.natural,
  legal: (g, rs) => ['draw', 'stand'],
  act(g, rs, p, action) {
    if (action === 'draw') { rs.cards.push(g.draw()); g.addLog(`${p.name} draws`); }
    else g.addLog(`${p.name} stays on ${points(rs.cards)}`);
    rs.done = true;
  },
  dealerStep(g) {
    const r = g.round, d = r.dealer;
    if (d.hidden) { d.hidden = 0; if (d.natural) g.say('Banker has a natural 9!'); return false; }
    if (!d.natural && d.cards.length === 2 && points(d.cards) <= 5) {
      const allLost = Object.values(r.seats).every(rs => rs.natural);
      if (!allLost) { d.cards.push(g.draw()); return false; }
    }
    return true;
  },
  payout(g, rs) {
    const d = g.round.dealer, bet = rs.staked;
    const pt = points(rs.cards), dt = points(d.cards);
    if (rs.natural && d.natural) return { payout: bet, label: 'Push (both natural 9)' };
    if (rs.natural) return { payout: bet * 3, label: 'Natural 9! Pays 2:1' };
    if (d.natural) return { payout: 0, label: 'Banker natural 9' };
    if (pt > dt) return { payout: bet * 2, label: `Win ${pt} vs ${dt}` };
    if (pt === dt) return { payout: bet, label: `Push ${pt}` };
    return { payout: 0, label: `Lose ${pt} vs ${dt}` };
  },
  handsView: (g, rs) => [{ cards: rs.cards, value: points(rs.cards), natural: !!rs.natural, done: !!rs.done || !!rs.natural }],
  dealerView(g, r) {
    const d = r.dealer;
    const cards = d.cards.map((c, i) => (i < d.hidden ? 'back' : c));
    return { cards, value: d.hidden ? null : points(d.cards), natural: !d.hidden && !!d.natural };
  }
};

// ---- Blackjack: 6 decks, dealer stands on all 17s, blackjack pays 3:2, double on any two, one split.
RULES.blackjack = {
  deal(g) {
    const r = g.round;
    for (const rs of Object.values(r.seats)) { rs.hands = [{ cards: [], bet: rs.staked }]; rs.active = 0; }
    for (let k = 0; k < 2; k++) {
      for (const rs of Object.values(r.seats)) rs.hands[0].cards.push(g.draw());
      r.dealer.cards.push(g.draw());
    }
    r.dealer.hidden = 1; // hole card is the second one
    for (const rs of Object.values(r.seats)) {
      const h = rs.hands[0];
      if (isBlackjack(h)) { h.done = true; h.status = 'blackjack'; }
    }
    const up = r.dealer.cards[0];
    if ('ATJQK'.includes(up[0]) && bjTotal(r.dealer.cards).total === 21) {
      r.dealer.blackjack = true;
      g.say('Dealer has blackjack!');
      for (const rs of Object.values(r.seats)) for (const h of rs.hands) h.done = true;
      return g.startDealer();
    }
    g.say('Hit or stand?');
    g.startTurns();
  },
  needsAction: (g, rs) => rs.hands.some(h => !h.done),
  legal(g, rs, p) {
    const h = rs.hands[rs.active];
    const out = ['hit', 'stand'];
    if (h.cards.length === 2 && p.stack >= h.bet) {
      out.push('double');
      if (rs.hands.length === 1 && bjVal(h.cards[0]) === bjVal(h.cards[1])) out.push('split');
    }
    return out;
  },
  act(g, rs, p, action) {
    const h = rs.hands[rs.active];
    if (action === 'hit') {
      h.cards.push(g.draw());
      const t = bjTotal(h.cards).total;
      if (t > 21) { h.done = true; h.status = 'bust'; g.addLog(`${p.name} busts with ${t}`); }
      else if (t === 21) h.done = true;
    } else if (action === 'stand') {
      h.done = true;
    } else if (action === 'double') {
      p.stack -= h.bet; rs.staked += h.bet; h.bet *= 2; h.doubled = true;
      h.cards.push(g.draw());
      h.done = true;
      if (bjTotal(h.cards).total > 21) h.status = 'bust';
      g.addLog(`${p.name} doubles down`);
    } else if (action === 'split') {
      p.stack -= h.bet; rs.staked += h.bet;
      const aces = h.cards[0][0] === 'A';
      const second = { cards: [h.cards.pop()], bet: h.bet, split: true };
      h.split = true;
      h.cards.push(g.draw()); second.cards.push(g.draw());
      rs.hands.push(second);
      if (aces) { h.done = true; second.done = true; }
      for (const x of rs.hands) if (bjTotal(x.cards).total === 21) x.done = true;
      g.addLog(`${p.name} splits`);
    }
    while (rs.active < rs.hands.length - 1 && rs.hands[rs.active].done) rs.active++;
  },
  dealerStep(g) {
    const r = g.round, d = r.dealer;
    if (d.hidden) { d.hidden = 0; return false; }
    if (d.blackjack) return true;
    const live = Object.values(r.seats).some(rs => rs.hands.some(h => h.status !== 'bust' && h.status !== 'blackjack'));
    if (live && bjTotal(d.cards).total < 17) { d.cards.push(g.draw()); return false; }
    const t = bjTotal(d.cards).total;
    if (live) g.say(t > 21 ? 'Dealer busts! 💥' : `Dealer stands on ${t}`);
    return true;
  },
  payout(g, rs) {
    const d = g.round.dealer;
    const dt = bjTotal(d.cards).total;
    let payout = 0;
    const labels = [];
    for (const h of rs.hands) {
      const t = bjTotal(h.cards).total;
      if (h.status === 'bust') { labels.push('Bust'); continue; }
      if (h.status === 'blackjack') {
        if (d.blackjack) { payout += h.bet; labels.push('Push'); }
        else { payout += h.bet + Math.floor(h.bet * 1.5); labels.push('Blackjack! 3:2'); }
        continue;
      }
      if (d.blackjack) { labels.push('Dealer blackjack'); continue; }
      if (dt > 21 || t > dt) { payout += h.bet * 2; labels.push(`Win ${t}`); }
      else if (t === dt) { payout += h.bet; labels.push(`Push ${t}`); }
      else labels.push(`Lose ${t}`);
    }
    return { payout, label: labels.join(' · ') };
  },
  handsView: (g, rs) => rs.hands.map(h => {
    const { total, soft } = bjTotal(h.cards);
    return { cards: h.cards, value: total, soft: soft && total < 21, bet: h.bet, status: h.status || null, done: !!h.done, doubled: !!h.doubled };
  }),
  dealerView(g, r) {
    const d = r.dealer;
    const cards = d.cards.map((c, i) => (d.hidden && i === 1 ? 'back' : c));
    const vis = d.hidden ? [d.cards[0]] : d.cards;
    const t = bjTotal(vis).total;
    return { cards, value: t, bust: !d.hidden && t > 21, blackjack: !d.hidden && !!d.blackjack };
  }
};

// ---- Baccarat (Punto Banco): bet Player, Banker or Tie. Fixed drawing rules.
RULES.baccarat = {
  deal(g) {
    const r = g.round;
    r.player = []; r.banker = [];
    r.player.push(g.draw()); r.banker.push(g.draw()); r.player.push(g.draw()); r.banker.push(g.draw());
    g.say('No more bets!');
    g.startDealer();
  },
  needsAction: () => false,
  legal: () => [],
  act() {},
  dealerStep(g) {
    const r = g.round;
    const pt = points(r.player), bt = points(r.banker);
    if (r.stage === 0) {
      r.stage = 1;
      if (pt >= 8 || bt >= 8) { r.stage = 3; return RULES.baccarat.finish(g); }
      if (pt <= 5) { r.player.push(g.draw()); return false; }
    }
    if (r.stage === 1) {
      r.stage = 2;
      const third = r.player.length === 3 ? baccVal(r.player[2]) : null;
      let draw;
      if (third === null) draw = bt <= 5;
      else if (bt <= 2) draw = true;
      else if (bt === 3) draw = third !== 8;
      else if (bt === 4) draw = third >= 2 && third <= 7;
      else if (bt === 5) draw = third >= 4 && third <= 7;
      else if (bt === 6) draw = third === 6 || third === 7;
      else draw = false;
      if (draw) { r.banker.push(g.draw()); return false; }
    }
    return RULES.baccarat.finish(g);
  },
  finish(g) {
    const r = g.round;
    const pt = points(r.player), bt = points(r.banker);
    r.outcome = pt > bt ? 'player' : bt > pt ? 'banker' : 'tie';
    g.history.push(r.outcome[0].toUpperCase());
    if (g.history.length > 60) g.history.shift();
    g.say(r.outcome === 'tie' ? `Tie at ${pt}!` : `${r.outcome === 'player' ? 'Player' : 'Banker'} wins, ${Math.max(pt, bt)} over ${Math.min(pt, bt)}`);
    return true;
  },
  payout(g, rs) {
    const o = g.round.outcome, b = rs.bet;
    let payout = 0;
    if (o === 'tie') {
      payout += (b.tie || 0) * 9 + (b.player || 0) + (b.banker || 0);
    } else if (o === 'player') {
      payout += (b.player || 0) * 2;
    } else {
      payout += (b.banker || 0) + Math.floor((b.banker || 0) * 0.95);
    }
    const label = o === 'tie' ? 'Tie' : o === 'player' ? 'Player wins' : 'Banker wins';
    return { payout, label };
  },
  handsView: () => [],
  dealerView: () => null,
  extraView(g, r) {
    return {
      player: { cards: r.player, value: points(r.player) },
      banker: { cards: r.banker, value: points(r.banker) },
      outcome: r.outcome || null
    };
  }
};

module.exports = { BankTable, GAMES, NUM_SEATS, points, bjTotal, makeShoe, RULES };
