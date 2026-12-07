const assert = require('assert');
const { RaceTable, makeTrack, LENGTH, MAX_PLAYERS } = require('../lib/race');
const { Rankings } = require('../lib/rankings');

let t = 1e6;
const make = () => { const g = new RaceTable('r1', 'host', { kind: 'dog' }); g.clock = () => t; return g; };

{ // track is the same for the same seed and leaves room at both ends
  const a = makeTrack(42), b = makeTrack(42);
  assert.deepStrictEqual(a, b);
  assert.ok(a.obstacles.length > 5 && a.gems.length > 2);
  assert.ok(a.obstacles.every(o => o.x >= 400 && o.x < LENGTH - 100));
  console.log('race track ok');
}

{ // players, cap, looks
  const g = make();
  for (let i = 0; i < MAX_PLAYERS; i++) assert.strictEqual(g.join('p' + i, 'P' + i), null);
  assert.match(g.join('late', 'Late'), /full/);
  assert.strictEqual(g.players.p0.animal, 'dog');
  g.setLook('p0', { animal: 'horse', color: '#2f6fc0' });
  assert.strictEqual(g.players.p0.animal, 'horse');
  g.setLook('p0', { color: 'javascript:alert(1)' });
  assert.strictEqual(g.players.p0.color, '#2f6fc0');
  assert.strictEqual(g.kick('p1'), 'No such player', 'private ids do not work');
  assert.strictEqual(g.kick(g.pub('p1')), null);
  console.log('race players ok');
}

{ // a full race: anti-teleport, finishing order, power-ups, results
  const g = make();
  g.join('host', 'Kent'); g.join('a', 'Ann'); g.join('b', 'Ben');
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'countdown');
  g.report('a', { x: 500, y: 0 });
  assert.strictEqual(g.players.a.x, 0, 'no moving before GO');
  t += 3800; g.tick();
  assert.strictEqual(g.phase, 'race');
  t += 100; g.report('a', { x: 3000, y: 0 });
  assert.ok(g.players.a.x < 120, 'teleporting is cut back: ' + g.players.a.x);
  // everyone runs at a legal pace
  for (let i = 0; i < 500 && g.phase === 'race'; i++) {
    t += 100;
    g.report('a', { x: g.players.a.x + 30, y: 0 });
    g.report('b', { x: g.players.b.x + 25, y: 0 });
    g.report('host', { x: g.players.host.x + 20, y: 0 });
    if (i === 30) {
      // Ben grabs the first gem when near it
      const gem = g.track.gems[0];
      g.players.b.x = gem.x;
      assert.strictEqual(g.pickup('b', 0), 'item');
      assert.ok(g.players.b.item);
      assert.strictEqual(g.pickup('b', 0), null, 'each gem once');
      assert.strictEqual(g.pickup('a', 5), null, 'too far away');
    }
    if (i === 40) {
      g.players.b.item = 'storm';
      g.use('b');
      assert.ok(g.players.a.effects.slow > t, 'storm slows the runner ahead');
      assert.ok(!g.players.host.effects.slow, 'not the runner behind');
    }
    g.tick();
  }
  assert.deepStrictEqual(g.order.slice(0, 1), ['a']);
  // the race ends when all finish
  assert.strictEqual(g.phase, 'results');
  assert.strictEqual(g.result.standings[0].name, 'Ann');
  assert.ok(g.result.standings[0].time > 0);
  const v = g.viewFor('b');
  assert.strictEqual(v.result.winners[0], g.pub('a'));
  assert.ok(!JSON.stringify(v).match(/"(a|b|host)"/), 'no private ids in the view');
  const rk = new Rankings(null);
  rk.applyParty('race', g.result);
  assert.strictEqual(rk.partyBadge('race', 'a').wins, 1);
  assert.strictEqual(rk.partyBadge('race', 'a').title, 'Trotter');
  assert.strictEqual(rk.raceLeaderboard()[0].name, 'Ann');
  assert.strictEqual(rk.quizLeaderboard().length, 0, 'race wins are separate from quiz wins');
  console.log('race flow ok');
}

{ // shield absorbs a storm; race ends 20s after the winner even if others are stuck
  const g = make();
  g.join('a', 'Ann'); g.join('b', 'Ben');
  g.start(); t += 3800; g.tick();
  t += 100; g.report('a', { x: 50 }); g.report('b', { x: 10 });
  g.players.a.effects.shield = t + 5000;
  g.players.b.item = 'storm'; g.use('b');
  assert.ok(!(g.players.a.effects.slow > t), 'shield blocked the storm');
  assert.ok(!(g.players.a.effects.shield > t), 'and was used up');
  g.players.a.x = LENGTH - 10; g.players.a.at = t; t += 100; g.report('a', { x: LENGTH + 5 });
  assert.ok(g.players.a.finish != null);
  t += 19000; g.tick(); assert.strictEqual(g.phase, 'race');
  t += 2000; g.tick(); assert.strictEqual(g.phase, 'results');
  assert.strictEqual(g.result.standings[1].time, null, 'Ben did not finish');
  console.log('race shield and timeout ok');
}
