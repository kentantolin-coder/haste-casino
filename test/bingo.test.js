const assert = require('assert');
const { BingoGame, makeCard, need, MASKS, MAX_PLAYERS } = require('../lib/bingo');
const { Rankings } = require('../lib/rankings');

let t = 1e6;
const make = (o = {}) => { const g = new BingoGame('b1', 'host', o); g.clock = () => t; return g; };

{ // cards follow the column rules and have a free centre
  for (let k = 0; k < 50; k++) {
    const c = makeCard();
    assert.strictEqual(c.length, 25); assert.strictEqual(c[12], 0);
    c.forEach((n, i) => { if (i !== 12) { const col = i % 5; assert.ok(n >= col * 15 + 1 && n <= col * 15 + 15); } });
    assert.strictEqual(new Set(c).size, 25);
  }
  const c = makeCard();
  assert.strictEqual(need(c, new Set([c[10], c[11], c[13], c[14]]), 'line'), 0, 'middle row with the free centre');
  assert.strictEqual(need(c, new Set([c[0], c[4], c[20]]), 'corners'), 1);
  assert.strictEqual(MASKS.x[0].length, 9); assert.strictEqual(MASKS.frame[0].length, 16);
  console.log('bingo cards ok');
}

{ // join cap, settings, kick
  const g = make({ pattern: 'x', speed: 'fast', rounds: 2 });
  assert.deepStrictEqual([g.settings.pattern, g.settings.speed, g.settings.rounds], ['x', 'fast', 2]);
  g.setSettings({ pattern: 'nope', rounds: 9 });
  assert.deepStrictEqual([g.settings.pattern, g.settings.rounds], ['x', 2]);
  for (let i = 0; i < MAX_PLAYERS; i++) assert.strictEqual(g.join('p' + i, 'P' + i), null);
  assert.match(g.join('late', 'L'), /full/);
  assert.strictEqual(g.kick('p0'), 'No such player');
  assert.strictEqual(g.kick(g.pub('p0')), null);
  console.log('bingo players ok');
}

{ // a series: calls, false claims, shared wins, final standings
  const g = make({ pattern: 'corners', speed: 'fast', rounds: 2 });
  g.join('host', 'Kent'); g.join('a', 'Ann'); g.join('b', 'Ben');
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'playing');
  assert.match(g.setSettings({ rounds: 1 }), /when this game ends/);
  // rig the draw so Ann and Ben complete their corners on the same ball
  const A = g.players.a.card, B = g.players.b.card;
  const want = [A[0], A[4], A[20], B[0], B[4], B[20]];
  const shared = A[24];
  g.players.b.card[24] = shared; // both need this one last
  g.balls = [...new Set([...want, shared, ...g.balls])];
  t += 4000; g.tick();
  assert.strictEqual(g.called.length, 1);
  assert.match(g.claim('a'), /Not a bingo/);
  assert.strictEqual(g.players.a.lockUntil, 3);
  for (let i = 0; i < 6; i++) { t += 3000; g.tick(); }
  assert.strictEqual(g.called.length, 7);
  let v = g.viewFor('a');
  assert.strictEqual(v.players.find(p => p.id === g.pub('a')).need, 0);
  assert.strictEqual(g.claim('a'), null);
  assert.ok(g.claimUntil > t);
  t += 1000; g.tick(); // no more balls while the claim is checked
  assert.strictEqual(g.called.length, 7);
  assert.strictEqual(g.claim('b'), null, 'same-ball claim inside the grace window');
  assert.match(g.claim('host') || '', /Not a bingo/);
  t += 2600; g.tick();
  assert.strictEqual(g.phase, 'break');
  assert.deepStrictEqual(g.roundResult.winners.sort(), ['a', 'b']);
  t += 9000; g.tick();
  assert.strictEqual(g.phase, 'playing'); assert.strictEqual(g.series.game, 2);
  assert.strictEqual(g.series.patternNow, 'corners');
  // round 2: nobody claims, all 75 balls go
  for (let i = 0; i < 80 && g.phase === 'playing'; i++) { t += 4000; g.tick(); }
  assert.strictEqual(g.phase, 'final');
  assert.strictEqual(g.called.length, 75);
  assert.deepStrictEqual(g.result.standings.map(s => [s.name, s.score, s.place]), [['Ann', 1, 1], ['Ben', 1, 1], ['Kent', 0, 3]]);
  assert.deepStrictEqual(g.result.winners.sort(), ['a', 'b']);
  v = g.viewFor('b');
  assert.ok(!JSON.stringify(v).match(/"(a|b|host)"/), 'no private ids in the view');
  const rk = new Rankings(null);
  rk.applyParty('bingo', g.result);
  assert.strictEqual(rk.partyBadge('bingo', 'a').wins, 1);
  assert.strictEqual(rk.partyBadge('bingo', 'a').title, 'Lucky Dauber');
  assert.strictEqual(rk.partyLeaderboard('bingo').length, 3);
  console.log('bingo series ok');
}

{ // "any line" series steps the pattern up each round
  const g = make({ pattern: 'line', rounds: 3 });
  g.join('a', 'Ann'); g.start();
  assert.strictEqual(g.series.patternNow, 'line');
  g.finishRound(); t += 9000; g.tick();
  assert.strictEqual(g.series.patternNow, 'corners');
  console.log('bingo pattern ladder ok');
}
