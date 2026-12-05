const assert = require('assert');
const { BankTable, points, bjTotal, RULES } = require('../lib/bank');

let NOW = 1e12;
const rt = g => { const h = BankTable.fromJSON(JSON.parse(JSON.stringify(g))); h.clock = () => NOW; return h; };
const adv = (g, ms) => { NOW += ms; g.tick(); };
const mk = (type, opts) => { const g = new BankTable('t', 'p0', type, opts); g.clock = () => NOW; return g; };
let rng = 99; const rand = () => (rng = (rng * 1103515245 + 12345) % 2147483648) / 2147483648;

// ---- values ----
assert.equal(points(['9h', 'Kd']), 9);
assert.equal(points(['7h', '8d']), 5);
assert.equal(points(['Ah', 'Tc', '8s']), 9);
assert.deepEqual(bjTotal(['Ah', '6d']), { total: 17, soft: true });
assert.deepEqual(bjTotal(['Ah', '6d', 'Tc']), { total: 17, soft: false });
assert.equal(bjTotal(['Ah', 'Ad', '9c']).total, 21);
console.log('values ok');

// ---- random play: stacks always equal buy-ins + sum of round deltas, no negative stacks ----
for (const type of ['lucky9', 'blackjack', 'baccarat']) {
  for (let trial = 0; trial < 60; trial++) {
    let g = mk(type, { minBet: 10 });
    const n = 1 + Math.floor(rand() * 7);
    const buy = {}, net = {};
    for (let i = 0; i < n; i++) { g.join('p' + i, 'P' + i); buy['p' + i] = 200 + Math.floor(rand() * 800); net['p' + i] = 0; g.sit('p' + i, i, buy['p' + i]); }
    let lastSettled = 0;
    for (let step = 0; step < 4000 && g.roundNumber < 25; step++) {
      g = rt(g);
      if (g.phase === 'betting') {
        for (let i = 0; i < n; i++) {
          const p = g.players['p' + i];
          if (p.stack < 10 || g.bets[i]) continue;
          const amt = 10 + Math.floor(rand() * Math.min(490, p.stack - 10));
          if (type === 'baccarat') {
            const spot = ['player', 'banker', 'tie'][Math.floor(rand() * 3)];
            assert.equal(g.bet(p.id, { [spot]: Math.min(amt, 500) }), null);
          } else assert.equal(g.bet(p.id, Math.min(amt, 500)), null);
          if (rand() < 0.7) g.setReady(p.id);
        }
        if (!g.pending) break; // nobody can bet
        adv(g, g.pending.at - NOW);
      } else if (g.phase === 'playing' && g.round.toAct >= 0) {
        const id = g.seats[g.round.toAct];
        const L = g.legalActions(id);
        assert(L && L.length);
        if (rand() < 0.05) adv(g, g.settings.turnTime * 1000 + 1);
        else assert.equal(g.act(id, L[Math.floor(rand() * L.length)]), null);
      } else adv(g, g.pending.at - NOW);
      for (const p of Object.values(g.players)) assert(p.stack >= 0, 'negative stack');
      if (g.settled && g.settled.id !== lastSettled) {
        lastSettled = g.settled.id;
        for (const d of g.settled.deltas) net[d.id] += d.delta;
        if (g.phase === 'settled') for (const id in buy) assert.equal(g.players[id].stack, buy[id] + net[id], `${type} stack accounting`);
      }
      // hidden dealer cards are never in the view while hidden
      const v = g.viewFor('p0');
      if (g.round && g.round.dealer.hidden && v.dealer) assert(v.dealer.cards.includes('back'));
    }
    assert(g.roundNumber > 0, type + ' played rounds');
  }
  console.log(type + ' random play ok');
}

// ---- rigged scenarios ----
function rigged(type, cards) {
  const g = mk(type, { minBet: 10 });
  g.join('a', 'A'); g.sit('a', 0, 1000);
  g.bet('a', type === 'baccarat' ? cards.bet : 100);
  g.shoe = Array(200).fill('2c').concat(cards.deck.slice().reverse()); // draw() pops from the end
  g.setReady('a'); adv(g, 600);
  return g;
}
const finish = g => { for (let i = 0; i < 20 && g.phase !== 'settled'; i++) { if (g.phase === 'playing') g.act('a', 'stand'); else adv(g, 1000); } return g; };

// Lucky 9 natural pays 2:1
{ const g = finish(rigged('lucky9', { deck: ['9h', '2c', 'Kd', '3c'] })); assert.equal(g.players.a.stack, 1200); }
// Lucky 9 lose 3 vs dealer 8 (dealer stands on 8)
{ const g = finish(rigged('lucky9', { deck: ['Ah', '5c', '2d', '3c'] })); assert.equal(g.players.a.stack, 900); }
console.log('lucky9 payouts ok');

// Blackjack pays 3:2
{ const g = finish(rigged('blackjack', { deck: ['Ah', '9c', 'Kd', '7c'] })); assert.equal(g.players.a.stack, 1150); }
// Dealer blackjack beats 20
{ const g = finish(rigged('blackjack', { deck: ['Kh', 'Ac', 'Qd', 'Tc'] })); assert.equal(g.players.a.stack, 900); }
// Double down win: 11 vs dealer 9 -> doubles to 200, draws 10 -> 21, dealer 19
{ const g = rigged('blackjack', { deck: ['6h', '9c', '5d', 'Tc', 'Ts'] });
  assert(g.legalActions('a').includes('double'));
  g.act('a', 'double'); finish(g); assert.equal(g.players.a.stack, 1200); }
console.log('blackjack payouts ok');

// Baccarat: banker wins 9 vs 7 (naturals) -> banker bet pays 0.95
{ const g = finish(rigged('baccarat', { bet: { banker: 100 }, deck: ['4h', '5c', '3d', '4c'] })); assert.equal(g.players.a.stack, 1095); }
// Baccarat tie pays 8:1 on tie bet, pushes player bet
{ const g = finish(rigged('baccarat', { bet: { tie: 10, player: 100 }, deck: ['8h', '8c', 'Kd', 'Kc'] })); assert.equal(g.players.a.stack, 1000 - 110 + 90 + 100); }
console.log('baccarat payouts ok');
