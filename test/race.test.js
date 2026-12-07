const assert = require('assert');
const { RaceTable, makeTrack, LENGTH, MAX_PLAYERS, HEROES, COURSES } = require('../lib/race');
const { Rankings } = require('../lib/rankings');

let t = 1e6;
const make = (o = { rounds: 1, course: 'medium' }) => { const g = new RaceTable('r1', 'host', o); g.clock = () => t; return g; };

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
  assert.ok(HEROES[g.players.p0.hero], 'everyone starts with a hero');
  g.setLook('p0', { hero: 'sage', color: '#2f6fc0' });
  assert.strictEqual(g.players.p0.hero, 'sage');
  g.setLook('p0', { hero: 'toString' });
  assert.strictEqual(g.players.p0.hero, 'sage', 'only real heroes');
  g.setLook('p0', { color: 'javascript:alert(1)' });
  assert.strictEqual(g.players.p0.color, '#2f6fc0');
  assert.strictEqual(g.kick('p1'), 'No such player', 'private ids do not work');
  assert.strictEqual(g.kick(g.pub('p1')), null);
  console.log('race players ok');
}

{ // a full race: anti-teleport, finishing order, power-ups, results
  const g = make();
  g.join('host', 'Kent'); g.join('a', 'Ann'); g.join('b', 'Ben');
  for (const id of ['host', 'a', 'b']) g.setLook(id, { hero: 'ranger' });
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
  g.setLook('a', { hero: 'ranger' }); g.setLook('b', { hero: 'ranger' });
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

{ // settings, perks, and a 3-race series with points and an automatic next race
  const g = make({ rounds: 3, course: 'short', place: 'ember' });
  assert.deepStrictEqual([g.settings.rounds, g.settings.course, g.settings.place], [3, 'short', 'ember']);
  g.setSettings({ rounds: 9, course: 'huge', place: 'moon' });
  assert.deepStrictEqual([g.settings.rounds, g.settings.course, g.settings.place], [3, 'short', 'ember'], 'bad values ignored');
  g.join('a', 'Ann'); g.join('b', 'Ben'); g.join('c', 'Cal');
  g.setLook('a', { hero: 'paladin' }); g.setLook('b', { hero: 'djinn' }); g.setLook('c', { hero: 'count' });
  const run = winnerOrder => {
    assert.strictEqual(g.phase, 'countdown');
    t += 3800; g.tick();
    for (let i = 0; i < 400 && g.phase === 'race'; i++) {
      t += 100;
      winnerOrder.forEach((id, k) => g.report(id, { x: g.players[id].x + 40 - k * 5 }));
      g.tick();
    }
    assert.strictEqual(g.phase, 'results');
  };
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.track.length, COURSES.short.length);
  assert.strictEqual(g.track.place, 'ember');
  assert.ok(g.players.a.effects.shield > g.startAt, 'paladin starts shielded');
  assert.match(g.setSettings({ rounds: 1 }), /after this series/);
  // djinn storm: count is immune, paladin's shield absorbs it
  t += 3800; g.tick(); t += 100;
  g.report('a', { x: 60 }); g.report('c', { x: 50 }); g.report('b', { x: 10 });
  g.players.b.item = 'storm'; g.use('b');
  assert.ok(!(g.players.c.effects.slow > t), 'count ignores storms');
  assert.ok(!(g.players.a.effects.shield > t), 'shield used up');
  g.phase = 'countdown'; g.startAt = t; // rewind into run()'s expected state
  for (const id of ['a', 'b', 'c']) { g.players[id].x = 0; g.players[id].at = 0; }
  run(['a', 'b', 'c']);
  assert.strictEqual(g.raceResult.race, 1);
  assert.deepStrictEqual(g.raceResult.standings.map(s => s.points), [12, 10, 8]);
  assert.strictEqual(g.result, null, 'no series result yet');
  let v = g.viewFor('a');
  assert.strictEqual(v.series.race, 1); assert.strictEqual(v.series.table[0].id, g.pub('a'));
  assert.ok(v.nextAt > t);
  t += 15000; g.tick(); // next race starts by itself
  run(['b', 'a', 'c']);
  assert.strictEqual(g.start(), null, 'host can start the next race early');
  run(['b', 'c', 'a']);
  assert.ok(g.series.done);
  // a: 12+10+8 = 30, b: 10+12+12 = 34, c: 8+8+10 = 26
  assert.deepStrictEqual(g.result.standings.map(s => [s.name, s.points, s.wins]), [['Ben', 34, 2], ['Ann', 30, 1], ['Cal', 26, 0]]);
  assert.deepStrictEqual(g.result.winners, ['b']);
  const rk = new Rankings(null);
  rk.applyParty('race', g.result);
  assert.strictEqual(rk.partyBadge('race', 'b').wins, 1, 'a series counts as one win');
  v = g.viewFor('c');
  assert.ok(!JSON.stringify(v).match(/"(a|b|c)"/), 'no private ids in the view');
  assert.strictEqual(g.setSettings({ rounds: 5, place: 'mix' }), null, 'settings open again');
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.series.no, 2); assert.strictEqual(g.series.rounds, 5);
  console.log('race series ok');
}
