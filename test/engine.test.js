const assert = require('assert');
const { Game, bestHand, cmp } = require('../game');

// ---- hand evaluator ----
const name = cs => bestHand(cs.split(' ')).name;
assert.equal(name('As Ks Qs Js Ts 2d 3c'), 'Straight Flush');
assert.equal(name('Ah 2d 3c 4s 5h 9d Kc'), 'Straight');
assert.equal(name('9h 9d 9c 4s 4h 2d Kc'), 'Full House');
assert.equal(name('9h 9d 4c 4s 2h 2d Kc'), 'Two Pair');
assert.equal(name('2h 7h 9h Jh Kh 3d 3c'), 'Flush');
assert.equal(name('8h 8d 8c 8s Kh 3d 3c'), 'Four of a Kind');
const s = cs => bestHand(cs.split(' ')).score;
assert(cmp(s('Ah Ad 5c 6s 9h 2d 3c'), s('Kh Kd 5c 6s 9h Qd Jc')) > 0, 'aces beat kings');
assert(cmp(s('Ah 2d 3c 4s 5h 9d Kc'), s('2h 3d 4c 5s 6h 9d Kc')) < 0, 'wheel < 6-high straight');
assert(cmp(s('Ah Kd 9c 9s 5h 5d 2c'), s('Qh Jd 9c 9s 5h 5d 2c')) > 0, 'kicker on two pair');
console.log('evaluator ok');

// ---- helpers: a fake clock, and a save/load round trip on every step like the server does ----
let NOW = 1e12;
const roundTrip = g => { const h = Game.fromJSON(JSON.parse(JSON.stringify(g))); h.clock = () => NOW; return h; };
const advance = (g, ms) => { NOW += ms; g.tick(); };
const newGame = (host, opts) => { const g = new Game('t', host, opts); g.clock = () => NOW; return g; };

let rng = 12345; const rand = () => (rng = (rng * 1103515245 + 12345) % 2147483648) / 2147483648;
const chips = g => Object.values(g.players).reduce((a, p) => a + (p.stack || 0) + (g.hand && !g.hand.done ? p.total || 0 : 0), 0);

// ---- random simulation through serialisation ----
for (let trial = 0; trial < 200; trial++) {
  let g = newGame('p0', { sb: 1, bb: 2, startingStack: 100 });
  const n = 2 + Math.floor(rand() * 8);
  let total = 0;
  for (let i = 0; i < n; i++) {
    g.join('p' + i, 'P' + i);
    const buy = 5 + Math.floor(rand() * 200);
    total += buy;
    assert.equal(g.sit('p' + i, i, buy), null);
  }
  g.start();
  for (let step = 0; step < 3000; step++) {
    g = roundTrip(g);
    const h = g.hand;
    if (h && h.toAct >= 0 && !h.done) {
      const id = g.seats[h.toAct];
      const L = g.legalActions(id);
      // public view must agree with the engine about the legal actions
      assert.deepEqual(g.viewFor(null).hand.legal, L);
      const r = rand();
      if (r < 0.03) advance(g, g.settings.turnTime * 1000 + 1);           // let the clock run out
      else if (r < 0.18 && !L.check) g.act(id, 'fold');
      else if (r < 0.6 || !L.raise) assert.equal(g.act(id, L.check ? 'check' : 'call'), null);
      else assert.equal(g.act(id, 'raise', L.raise.min + Math.floor(rand() * (L.raise.max - L.raise.min + 1))), null);
    } else if (g.pending) {
      advance(g, g.pending.at - NOW);
    } else {
      // between hands: rebuy busted / un-sit-out players, or stop
      for (const p of Object.values(g.players)) {
        if (p.seat >= 0 && p.sittingOut) g.setSittingOut(p.id, false);
        if (p.seat >= 0 && p.stack === 0 && rand() < 0.4) { g.rebuy(p.id, 50); total += 50; }
      }
      if (!g.pending) break;
    }
    if (!g.hand || g.hand.done) assert.equal(chips(g), total, `chips conserved trial ${trial}`);
    // the public view never contains hidden hole cards
    const v = g.viewFor(null);
    for (const p of v.seats) if (p && !g.players[p.id].shown) assert(p.cards.every(c => c === 'back'), 'hidden cards leaked');
  }
  assert(g.handNumber > 0);
}
console.log('simulation ok (200 tables, serialised every step)');

// ---- specific side-pot scenario ----
{
  const g = newGame('a');
  ['a', 'b', 'c'].forEach((id, i) => { g.join(id, id); g.sit(id, i, [50, 100, 100][i]); });
  g.start(); advance(g, 1500);
  g.players.a.cards = ['As', 'Ah']; g.players.b.cards = ['Ks', 'Kh']; g.players.c.cards = ['2c', '7d'];
  g.hand.deck = ['x', 'Qd', 'x', 'Jh', 'x', '9c', '4d', '3s', 'x'];
  while (g.hand && g.hand.toAct >= 0) { const id = g.seats[g.hand.toAct]; const L = g.legalActions(id); g.act(id, L.raise ? 'raise' : 'call', L.raise ? L.raise.max : 0); }
  for (let i = 0; i < 5 && !g.hand.done; i++) advance(g, 1200);
  assert.equal(g.players.a.stack, 150, 'a wins main pot 150');
  assert.equal(g.players.b.stack, 100, 'b wins side pot 100');
  assert.equal(g.players.c.stack, 0);
  console.log('side pot ok');
}

// ---- spectators can never act ----
{
  const g = newGame('a');
  ['a', 'b'].forEach((id, i) => { g.join(id, id); g.sit(id, i, 100); });
  g.join('spec', 'Spec');
  g.start(); advance(g, 1500);
  assert.equal(g.legalActions('spec'), null);
  while (g.hand.toAct >= 0) { const id = g.seats[g.hand.toAct]; const L = g.legalActions(id); g.act(id, L.raise ? 'raise' : 'call', 1e6); }
  assert.equal(g.legalActions('spec'), null, 'spectator has no actions during runout');
  assert.notEqual(g.act('spec', 'fold'), null);
  console.log('spectator guard ok');
}

// ---- turn timer: check when possible, fold otherwise, sit out after two misses ----
{
  const g = newGame('a', { sb: 1, bb: 2 });
  ['a', 'b', 'c'].forEach((id, i) => { g.join(id, id); g.sit(id, i, 100); });
  g.start(); advance(g, 1500);
  const first = g.seats[g.hand.toAct];
  advance(g, 29000);
  assert.equal(g.seats[g.hand.toAct], first, 'not timed out early');
  advance(g, 1001);
  assert(g.players[first].folded, 'facing a bet, timeout folds');
  assert.equal(g.players[first].missedTurns, 1);
  console.log('turn timer ok');
}

// ---- watch only: observers sit in the gallery, see no hole cards, and leave the seat if they were playing ----
{
  const g = newGame('a', { sb: 1, bb: 2 });
  ['a', 'b'].forEach((id, i) => { g.join(id, id); g.sit(id, i, 100); });
  g.join('w', 'Watcher'); g.join('x', 'Lurker');
  assert.equal(g.setWatching('w', true), null);
  g.start(); advance(g, 1500);
  const v = g.viewFor('w');
  assert(v.me.watching && v.me.seat === -1);
  assert.deepEqual(v.watchers.map(x => x.name).sort(), ['Lurker', 'Watcher']);
  assert(v.watchers.find(x => x.name === 'Watcher').me);
  assert(v.seats.filter(Boolean).every(p => p.cards.every(c => c === 'back')), 'observers never see hole cards');
  g.sit('w', 4, 100);
  assert(!g.players.w.watching, 'sitting down ends watching');
  g.setWatching('w', true);
  assert.equal(g.players.w.seat, -1, 'choosing to watch leaves the seat');
  console.log('watch only ok');
}

// ---- seat pictures: a small image per player, served by seat, never saved with the table ----
{
  const g = newGame('a', { sb: 1, bb: 2 });
  g.join('a', 'A'); g.sit('a', 3, 100); g.join('b', 'B');
  const img = 'data:image/jpeg;base64,' + Buffer.from('fakejpegbytes').toString('base64');
  assert.equal(g.setPhoto('a', img), null);
  assert.equal(g.viewFor('b').seats[3].photo, 1);
  assert.equal(g.photoOf(3).mime, 'image/jpeg');
  assert.equal(g.photoOf(3).buf.toString(), 'fakejpegbytes');
  assert.equal(g.photoOf(0), null);
  assert.ok(g.setPhoto('a', 'data:text/html;base64,PGI+'), 'only pictures');
  assert.ok(g.setPhoto('a', 'data:image/png;base64,' + 'A'.repeat(200000)), 'size limit');
  assert.ok(!JSON.stringify(g).includes('fakejpeg'), 'not in saves');
  assert.equal(roundTrip(g).photoOf(3), null);
  g.setPhoto('a', null);
  assert.equal(g.viewFor('b').seats[3].photo, 0);
  console.log('seat photos ok');
}
