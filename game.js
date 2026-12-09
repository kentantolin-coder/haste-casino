// Texas Hold'em engine (No-Limit). Pure, serialisable game logic: no networking,
// no timers. Time-based events are stored as deadlines and run by tick().
const crypto = require('crypto');
const { RANK_CHARS, HAND_NAMES, score5, cmp, bestHand } = require('./public/poker-eval.js');

const SUITS = ['c', 'd', 'h', 's'];

function newDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANK_CHARS) deck.push(r + s);
  // Fisher-Yates with crypto randomness
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const NUM_SEATS = 9;

class Game {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.hostId = hostId;
    this.settings = { sb: opts.sb || 1, bb: opts.bb || 2, startingStack: opts.startingStack || 200, turnTime: 30, dealer: opts.dealer === 'raprap' ? 'raprap' : 'lyra' };
    this.seats = Array(NUM_SEATS).fill(null);
    this.players = {}; // id -> player (seated or spectating)
    this.ledger = {};  // id -> { name, buyIn, cashOut }
    this.running = false;
    this.paused = false;
    this.hand = null;
    this.dealer = -1;
    this.handNumber = 0;
    this.log = [];
    this.chat = [];
    this.pending = null;          // { kind: 'start' | 'runout' | 'cleanup', at: ms }
    this.clock = () => Date.now(); // injectable; not serialised
    this.photos = new Map();       // id -> { buf, mime, v }: table pictures, kept out of saves
    this.photoN = 0;
  }

  // A player's own picture for their seat: a small image the browser has already shrunk, or null to remove it
  setPhoto(id, dataUrl) {
    const p = this.players[id];
    if (!p) return 'Unknown player';
    if (dataUrl == null || dataUrl === '') { this.photos.delete(id); return null; }
    const m = typeof dataUrl === 'string' && dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return 'That picture could not be used';
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 80000) return 'That picture is too big';
    this.photos.set(id, { buf, mime: 'image/' + m[1], v: ++this.photoN });
    return null;
  }
  photoOf(seat) { const id = this.seats[seat]; return id ? this.photos.get(id) || null : null; }

  addLog(msg) {
    this.log.push({ t: this.clock(), msg });
    if (this.log.length > 300) this.log.shift();
  }

  say(text) { this.speech = { n: (this.speech ? this.speech.n : 0) + 1, text }; }

  addChat(name, msg) {
    this.chat.push({ t: this.clock(), name, msg: String(msg).slice(0, 300) });
    if (this.chat.length > 100) this.chat.shift();
  }

  // ---------- seating ----------
  join(id, name) {
    if (!this.players[id]) this.players[id] = { id, name, seat: -1, connected: true };
    else this.players[id].name = name || this.players[id].name;
    this.players[id].connected = true;
  }

  // Watch only: an observer sits in the gallery and is never offered a seat
  setWatching(id, on) {
    const p = this.players[id];
    if (!p) return 'Unknown player';
    p.watching = !!on;
    if (p.watching && p.seat >= 0) return this.stand(id);
    return null;
  }

  sit(id, seat, buyIn) {
    const p = this.players[id];
    if (!p) return 'Unknown player';
    if (p.seat >= 0) return 'Already seated';
    p.watching = false;
    if (seat < 0 || seat >= NUM_SEATS || this.seats[seat]) return 'Seat taken';
    buyIn = Math.floor(Number(buyIn) || this.settings.startingStack);
    if (buyIn <= 0 || buyIn > 1e9) return 'Invalid buy-in';
    p.seat = seat;
    p.stack = (p.stackLeft != null ? p.stackLeft : 0);
    if (p.stack === 0) { p.stack = buyIn; this.addBuyIn(p, buyIn); }
    delete p.stackLeft;
    p.sittingOut = false;
    p.inHand = false;
    this.seats[seat] = id;
    this.addLog(`${p.name} sat in seat ${seat + 1} with ${p.stack}`);
    this.maybeStart();
    return null;
  }

  addBuyIn(p, amt) {
    const l = this.ledger[p.id] || (this.ledger[p.id] = { name: p.name, buyIn: 0, cashOut: 0 });
    l.name = p.name;
    l.buyIn += amt;
  }

  rebuy(id, amt) {
    const p = this.players[id];
    if (!p || p.seat < 0) return 'Not seated';
    if (p.inHand && this.hand) return 'Wait until the hand ends';
    amt = Math.floor(Number(amt) || this.settings.startingStack);
    if (amt <= 0 || amt > 1e9) return 'Invalid amount';
    p.stack += amt;
    this.addBuyIn(p, amt);
    this.addLog(`${p.name} added ${amt} chips`);
    this.maybeStart();
    return null;
  }

  stand(id) {
    const p = this.players[id];
    if (!p || p.seat < 0) return 'Not seated';
    const h = this.hand;
    if (p.inHand && h && !h.done && !p.folded) {
      if (h.toAct === p.seat) this.act(id, 'fold');
      else {
        p.folded = true; p.lastAction = 'Fold';
        this.addLog(`${p.name} folds`);
        if (this.activePlayers().length === 1) { this.clearTurnTimer(); this.finishHand(); }
        else if (h.toAct >= 0 && this.bettingDone()) { this.clearTurnTimer(); this.advanceStreet(); }
      }
    }
    if (p.inHand && this.hand) { p.leaveAfterHand = true; return null; }
    this.removeFromSeat(p);
    return null;
  }

  removeFromSeat(p) {
    if (p.seat < 0) return;
    this.seats[p.seat] = null;
    const l = this.ledger[p.id];
    if (l) l.cashOut += p.stack;
    this.addLog(`${p.name} stood up with ${p.stack}`);
    p.seat = -1;
    p.stack = 0;
    p.inHand = false;
  }

  setSittingOut(id, val) {
    const p = this.players[id];
    if (!p || p.seat < 0) return;
    p.sittingOut = !!val;
    p.missedTurns = 0;
    if (!val) this.maybeStart();
  }

  // ---------- hand flow ----------
  eligibleSeats() {
    const out = [];
    for (let i = 0; i < NUM_SEATS; i++) {
      const id = this.seats[i];
      if (!id) continue;
      const p = this.players[id];
      if (p.stack > 0 && !p.sittingOut) out.push(i);
    }
    return out;
  }

  maybeStart() {
    if (this.running && !this.paused && !this.hand && !this.pending && this.eligibleSeats().length >= 2) {
      this.pending = { kind: 'start', at: this.clock() + 1500 };
    }
  }

  nextSeatFrom(seat, pred) {
    for (let k = 1; k <= NUM_SEATS; k++) {
      const s = (seat + k) % NUM_SEATS;
      const id = this.seats[s];
      if (id && pred(this.players[id], s)) return s;
    }
    return -1;
  }

  startHand() {
    if (this.hand || !this.running || this.paused) return;
    const elig = this.eligibleSeats();
    if (elig.length < 2) return;
    this.handNumber++;
    const inHandPred = p => p.inHand;
    for (const id of Object.values(this.players)) {
      Object.assign(id, { inHand: false, folded: false, allIn: false, bet: 0, total: 0, cards: [], acted: false, canReraise: true, shown: false, lastAction: null, won: 0, best: null });
    }
    for (const s of elig) this.players[this.seats[s]].inHand = true;

    this.dealer = this.nextSeatFrom(this.dealer < 0 ? NUM_SEATS - 1 : this.dealer, inHandPred);
    const headsUp = elig.length === 2;
    const sbSeat = headsUp ? this.dealer : this.nextSeatFrom(this.dealer, inHandPred);
    const bbSeat = this.nextSeatFrom(sbSeat, inHandPred);

    this.hand = {
      deck: newDeck(), board: [], street: 'preflop', currentBet: 0, minRaise: this.settings.bb,
      toAct: -1, sbSeat, bbSeat, results: null, turnDeadline: 0, lastAct: null, actN: 0
    };
    this.addLog(`-- Hand #${this.handNumber} (dealer: ${this.players[this.seats[this.dealer]].name}) --`);
    this.say(['Shuffle up and deal!', 'Cards in the air!', 'Good luck, everyone.', 'New hand. Let’s go!'][this.handNumber % 4]);
    this.postBlind(sbSeat, this.settings.sb, 'small blind');
    this.postBlind(bbSeat, this.settings.bb, 'big blind');
    this.hand.currentBet = this.settings.bb;

    // deal 2 cards each starting left of dealer
    for (let r = 0; r < 2; r++) {
      let s = this.dealer;
      for (let k = 0; k < elig.length; k++) {
        s = this.nextSeatFrom(s, inHandPred);
        this.players[this.seats[s]].cards.push(this.hand.deck.pop());
      }
    }
    this.hand.toAct = this.nextSeatFrom(bbSeat, p => p.inHand && !p.folded && !p.allIn);
    if (this.bettingDone()) return this.advanceStreet();
    this.startTurnTimer();
  }

  postBlind(seat, amt, label) {
    const p = this.players[this.seats[seat]];
    const a = Math.min(amt, p.stack);
    p.stack -= a; p.bet += a; p.total += a;
    if (p.stack === 0) p.allIn = true;
    p.lastAction = (label === 'small blind' ? 'SB ' : 'BB ') + a;
    this.addLog(`${p.name} posts ${label} ${a}`);
  }

  activePlayers() { // not folded, in hand
    return Object.values(this.players).filter(p => p.inHand && !p.folded);
  }

  pot() {
    return Object.values(this.players).reduce((a, p) => a + (p.total || 0), 0);
  }

  legalActions(id) {
    const h = this.hand;
    const p = this.players[id];
    if (!h || h.done || h.toAct < 0 || !p || !p.inHand || p.seat !== h.toAct) return null;
    const toCall = Math.min(h.currentBet - p.bet, p.stack);
    const maxTo = p.bet + p.stack;
    let minTo = h.currentBet + h.minRaise;
    if (minTo > maxTo) minTo = maxTo;
    // can't reopen betting if already acted and no full raise since
    const canRaise = maxTo > h.currentBet && p.canReraise !== false;
    return { check: toCall === 0, call: toCall, raise: canRaise ? { min: minTo, max: maxTo } : null, currentBet: h.currentBet };
  }

  act(id, action, amount) {
    const h = this.hand;
    const p = this.players[id];
    const legal = this.legalActions(id);
    if (!legal) return 'Not your turn';
    if (action === 'fold') {
      p.folded = true; p.lastAction = 'Fold';
      this.addLog(`${p.name} folds`);
    } else if (action === 'check') {
      if (!legal.check) return 'Cannot check';
      p.lastAction = 'Check';
      this.addLog(`${p.name} checks`);
    } else if (action === 'call') {
      if (legal.check) return this.act(id, 'check');
      const a = legal.call;
      p.stack -= a; p.bet += a; p.total += a;
      if (p.stack === 0) p.allIn = true;
      p.lastAction = p.allIn ? 'All in' : 'Call ' + a;
      this.addLog(`${p.name} calls ${a}${p.allIn ? ' (all in)' : ''}`);
    } else if (action === 'raise') {
      if (!legal.raise) return 'Cannot raise';
      let to = Math.floor(Number(amount));
      if (!Number.isFinite(to)) return 'Invalid amount';
      to = Math.max(legal.raise.min, Math.min(legal.raise.max, to));
      const add = to - p.bet;
      const raiseSize = to - h.currentBet;
      const fullRaise = raiseSize >= h.minRaise;
      p.stack -= add; p.bet = to; p.total += add;
      if (p.stack === 0) p.allIn = true;
      const wasBet = h.currentBet === 0;
      if (fullRaise) h.minRaise = raiseSize;
      h.currentBet = to;
      // everyone else must act again. A short all-in raise does not re-open
      // raising for players who already acted.
      for (const q of Object.values(this.players)) if (q !== p && q.inHand && !q.folded && !q.allIn) {
        if (fullRaise) q.canReraise = true;
        else if (q.acted) q.canReraise = false;
        q.acted = false;
      }
      p.lastAction = p.allIn ? 'All in' : (wasBet ? 'Bet ' : 'Raise ') + to;
      this.addLog(`${p.name} ${wasBet ? 'bets' : 'raises to'} ${to}${p.allIn ? ' (all in)' : ''}`);
      if (p.allIn) this.say(`${p.name} is ALL IN! 🔥`);
    } else return 'Unknown action';
    p.acted = true;
    h.lastAct = { seat: p.seat, text: p.lastAction, n: ++h.actN };
    this.afterAction();
    return null;
  }

  bettingDone() {
    const h = this.hand;
    const live = this.activePlayers();
    if (live.length <= 1) return true;
    const canAct = live.filter(p => !p.allIn);
    if (canAct.length === 0) return true;
    if (canAct.length === 1 && canAct[0].bet >= h.currentBet) return true;
    return canAct.every(p => p.acted && p.bet === h.currentBet);
  }

  afterAction() {
    const h = this.hand;
    if (!h) return;
    this.clearTurnTimer();
    if (this.activePlayers().length === 1) return this.finishHand();
    if (this.bettingDone()) return this.advanceStreet();
    h.toAct = this.nextSeatFrom(h.toAct, p => p.inHand && !p.folded && !p.allIn);
    this.startTurnTimer();
  }

  advanceStreet() {
    const h = this.hand;
    for (const p of Object.values(this.players)) { p.bet = 0; p.acted = false; p.canReraise = true; if (p.inHand && !p.folded && !p.allIn) p.lastAction = null; }
    h.currentBet = 0;
    h.minRaise = this.settings.bb;
    h.toAct = -1;
    if (h.street === 'river') return this.finishHand();
    const next = { preflop: 'flop', flop: 'turn', turn: 'river' }[h.street];
    h.deck.pop(); // burn
    const n = next === 'flop' ? 3 : 1;
    for (let i = 0; i < n; i++) h.board.push(h.deck.pop());
    h.street = next;
    this.addLog(`${next[0].toUpperCase() + next.slice(1)}: ${h.board.join(' ')}`);
    this.say({ flop: 'Here comes the flop.', turn: 'The turn…', river: 'And the river!' }[next]);
    const live = this.activePlayers();
    const canAct = live.filter(p => !p.allIn);
    if (canAct.length <= 1) {
      // run it out with a short pause between streets
      h.runout = true;
      for (const p of live) p.shown = true;
      this.pending = { kind: 'runout', at: this.clock() + 1200 };
      return;
    }
    h.toAct = this.nextSeatFrom(this.dealer, p => p.inHand && !p.folded && !p.allIn);
    this.startTurnTimer();
  }

  finishHand() {
    const h = this.hand;
    this.clearTurnTimer();
    h.toAct = -1;
    const all = Object.values(this.players).filter(p => p.inHand);
    const live = all.filter(p => !p.folded);
    const results = [];
    if (live.length === 1) {
      const w = live[0];
      const amt = this.pot();
      w.stack += amt; w.won = amt;
      results.push({ winners: [w.name], amount: amt, hand: null });
      this.addLog(`${w.name} wins ${amt}`);
    } else {
      h.street = 'showdown';
      for (const p of live) { p.shown = true; p.best = bestHand(p.cards.concat(h.board)); }
      // side pots
      const levels = [...new Set(all.map(p => p.total).filter(t => t > 0))].sort((a, b) => a - b);
      let prev = 0;
      const pots = [];
      for (const lv of levels) {
        let amt = 0;
        for (const p of all) amt += Math.max(0, Math.min(p.total, lv) - prev);
        const elig = live.filter(p => p.total >= lv);
        if (amt > 0) {
          if (elig.length === 0) { // only folded money here (shouldn't happen often) -> give to previous pot
            if (pots.length) pots[pots.length - 1].amt += amt; else pots.push({ amt, elig: live });
          } else if (pots.length && sameSet(pots[pots.length - 1].elig, elig)) pots[pots.length - 1].amt += amt;
          else pots.push({ amt, elig });
        }
        prev = lv;
      }
      pots.forEach((pot, i) => {
        if (pot.elig.length === 1) { // uncalled bet returned
          pot.elig[0].stack += pot.amt; pot.elig[0].won += pot.amt;
          this.addLog(`${pot.amt} returned to ${pot.elig[0].name}`);
          return;
        }
        let best = null, winners = [];
        for (const p of pot.elig) {
          const c = best ? cmp(p.best.score, best) : 1;
          if (c > 0) { best = p.best.score; winners = [p]; } else if (c === 0) winners.push(p);
        }
        const share = Math.floor(pot.amt / winners.length);
        let rem = pot.amt - share * winners.length;
        // odd chips go to first winner left of dealer
        winners.sort((a, b) => ((a.seat - this.dealer + NUM_SEATS) % NUM_SEATS) - ((b.seat - this.dealer + NUM_SEATS) % NUM_SEATS));
        for (const w of winners) { const x = share + (rem-- > 0 ? 1 : 0); w.stack += x; w.won += x; }
        const label = pots.length > 1 ? (i === 0 ? 'main pot' : `side pot ${i}`) : 'the pot';
        results.push({ winners: winners.map(w => w.name), amount: pot.amt, hand: winners[0].best.name, cards: winners[0].best.cards });
        this.addLog(`${winners.map(w => w.name).join(' & ')} win${winners.length > 1 ? '' : 's'} ${label} (${pot.amt}) with ${winners[0].best.name}`);
      });
      for (const p of live) this.addLog(`${p.name} shows ${p.cards.join(' ')} (${p.best.name})`);
    }
    h.results = results;
    h.done = true;
    this.settled = { id: this.handNumber, unit: this.settings.bb, deltas: all.map(p => ({ id: p.id, name: p.name, delta: p.won - p.total })) };
    if (results[0]) this.say(`${results[0].winners.join(' & ')} take${results[0].winners.length > 1 ? '' : 's'} it${results[0].hand ? ' with ' + results[0].hand : ''}!`);
    this.pending = { kind: 'cleanup', at: this.clock() + (live.length === 1 ? 2500 : 5000) };
  }

  cleanupHand() {
    this.hand = null;
    for (const p of Object.values(this.players)) {
      p.inHand = false; p.folded = false; p.allIn = false; p.bet = 0; p.total = 0; p.cards = []; p.lastAction = null; p.shown = false; p.best = null; p.won = 0;
      if (p.leaveAfterHand) { p.leaveAfterHand = false; this.removeFromSeat(p); }
    }
    this.maybeStart();
  }

  showCards(id) {
    const p = this.players[id];
    if (this.hand && this.hand.done && p && p.inHand && p.cards.length) { p.shown = true; this.addLog(`${p.name} shows ${p.cards.join(' ')}`); }
  }

  // ---------- time ----------
  startTurnTimer() {
    const h = this.hand;
    if (!h || h.toAct < 0) return;
    const p = this.players[this.seats[h.toAct]];
    h.turnDeadline = this.clock() + (p.connected === false ? 5 : this.settings.turnTime) * 1000;
  }

  clearTurnTimer() {
    if (this.hand) this.hand.turnDeadline = 0;
  }

  // Run every scheduled event that is due. Returns true if anything happened.
  tick() {
    const now = this.clock();
    let changed = false;
    for (let guard = 0; guard < 100; guard++) {
      if (this.pending && now >= this.pending.at) {
        const kind = this.pending.kind;
        this.pending = null;
        if (kind === 'start') this.startHand();
        else if (kind === 'runout') this.advanceStreet();
        else if (kind === 'cleanup') this.cleanupHand();
        changed = true;
        continue;
      }
      const h = this.hand;
      if (h && !h.done && h.toAct >= 0 && h.turnDeadline && now >= h.turnDeadline) {
        const id = this.seats[h.toAct];
        const p = this.players[id];
        const legal = this.legalActions(id);
        p.missedTurns = (p.missedTurns || 0) + 1;
        this.act(id, legal && legal.check ? 'check' : 'fold');
        if (p.missedTurns >= 2) { p.sittingOut = true; this.addLog(`${p.name} is now sitting out`); }
        changed = true;
        continue;
      }
      break;
    }
    return changed;
  }

  nextDeadline() {
    const h = this.hand;
    const ds = [this.pending ? this.pending.at : 0, h && !h.done && h.toAct >= 0 ? h.turnDeadline : 0].filter(Boolean);
    return ds.length ? Math.min(...ds) : 0;
  }

  // ---------- serialisation ----------
  toJSON() {
    const { clock, photos, ...data } = this;
    return data;
  }

  static fromJSON(data) {
    const g = new Game(data.id, data.hostId);
    Object.assign(g, data);
    g.photos = new Map();
    return g;
  }

  // ---------- host ----------
  start() { this.running = true; this.paused = false; this.addLog('Game started'); this.maybeStart(); }
  pause() { this.paused = true; this.addLog('Game will pause after this hand'); }

  // ---------- view ----------
  viewFor(viewerId) {
    const h = this.hand;
    const seats = this.seats.map((id, i) => {
      if (!id) return null;
      const p = this.players[id];
      const showCards = p.id === viewerId || (h && p.shown && p.inHand);
      return {
        seat: i, id: p.id, name: p.name, stack: p.stack, bet: p.bet || 0, inHand: !!(h && p.inHand),
        folded: !!p.folded, allIn: !!p.allIn, sittingOut: !!p.sittingOut, connected: p.connected !== false,
        lastAction: p.lastAction, won: p.won || 0,
        cards: h && p.inHand ? (showCards ? p.cards : p.cards.map(() => 'back')) : [],
        bestHand: h && p.inHand && showCards && h.board.length >= 3 ? bestHand(p.cards.concat(h.board)).name : null,
        isHost: p.id === this.hostId, photo: this.photos.has(p.id) ? this.photos.get(p.id).v : 0
      };
    });
    const me = this.players[viewerId];
    return {
      id: this.id, kind: 'holdem', type: 'holdem', gameName: "Texas Hold'em", settings: this.settings,
      running: this.running, paused: this.paused, speech: this.speech || null, dealerName: this.settings.dealer === 'raprap' ? 'Raprap' : 'Lyra',
      hostId: this.hostId, isHost: viewerId === this.hostId, handNumber: this.handNumber,
      seats, dealer: this.dealer,
      hand: h ? {
        board: h.board, street: h.street, toAct: h.toAct, pot: this.pot(), currentBet: h.currentBet,
        potBehind: this.pot() - Object.values(this.players).reduce((a, p) => a + (p.bet || 0), 0),
        results: h.results, turnDeadline: h.turnDeadline, lastAct: h.lastAct, done: !!h.done, sbSeat: h.sbSeat, bbSeat: h.bbSeat,
        legal: h.toAct >= 0 ? this.legalActions(this.seats[h.toAct]) : null
      } : null,
      nextAt: this.nextDeadline(),
      me: me ? { photo: this.photos.has(me.id) ? this.photos.get(me.id).v : 0, id: me.id, name: me.name, seat: me.seat, legal: this.legalActions(viewerId), sittingOut: !!me.sittingOut, watching: !!me.watching } : null,
      watchers: Object.values(this.players).filter(p => p.seat < 0 && p.connected !== false)
        .map(p => ({ name: p.name || 'Guest', me: p.id === viewerId, watching: !!p.watching })),
      ledger: this.ledgerView(),
      log: this.log.slice(-80), chat: this.chat.slice(-60),
      serverTime: this.clock()
    };
  }

  ledgerView() {
    return Object.entries(this.ledger).map(([id, l]) => {
      const p = this.players[id];
      const current = p && p.seat >= 0 ? p.stack : 0;
      return { name: l.name, buyIn: l.buyIn, cashOut: l.cashOut, stack: current, net: l.cashOut + current - l.buyIn };
    });
  }
}

function sameSet(a, b) { return a.length === b.length && a.every(x => b.includes(x)); }

module.exports = { Game, bestHand, score5, cmp, newDeck, NUM_SEATS };
