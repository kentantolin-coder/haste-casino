// Coil Clash: moving, eating, crashing, respawning, the end of a match, bots, and a room of 30.
const assert = require('assert');
const { CoilGame, MAX_PLAYERS, START_LEN, SEG } = require('../lib/coil');

let now = 1e6;
const make = () => { const g = new CoilGame('t', 'h'); g.clock = () => now; return g; };
const run = (g, ms, step = 50) => { for (let t = 0; t < ms; t += step) { now += step; g.tick(); } };
const place = (s, x, y, a) => { s.a = s.want = a; s.pts = s.pts.map((_, i) => ({ x: x - Math.cos(a) * SEG * i, y: y - Math.sin(a) * SEG * i })); };

// moving and steering
{
  const g = make(); g.join('h', 'Host');
  assert.strictEqual(g.start(), null);
  g.food.clear(); g.foodTarget = 0;
  const s = g.snakes.h;
  assert.ok(s.alive); assert.strictEqual(Math.round(s.len), START_LEN);
  place(s, 0, 0, 0);
  run(g, 1000);
  assert.ok(Math.abs(s.pts[0].x - 150) < 12, 'moves at normal speed: ' + s.pts[0].x);
  g.steer('h', { a: Math.PI / 2, b: 0 });
  run(g, 1000);
  assert.ok(Math.abs(s.a - Math.PI / 2) < 0.01, 'turns toward where it is steered');
  // the body keeps its spacing
  for (let i = 1; i < s.pts.length; i++) assert.ok(Math.hypot(s.pts[i].x - s.pts[i - 1].x, s.pts[i].y - s.pts[i - 1].y) <= SEG + 0.01);
  // eating
  g.addFood(s.pts[0].x, s.pts[0].y + 40, 5);
  run(g, 400);
  assert.ok(s.len >= START_LEN + 5 - 0.01, 'eats a pellet in front: ' + s.len);
  assert.ok(g.players.h.best >= START_LEN + 5);
  // boosting is faster and costs length, but not below the minimum
  const len0 = s.len; place(s, 0, 0, 0); g.steer('h', { a: 0, b: 1 });
  run(g, 1000);
  assert.ok(s.pts[0].x > 250, 'boosts: ' + s.pts[0].x);
  assert.ok(s.len < len0 && s.len > len0 - 7, 'boosting burns length');
  assert.ok(g.food.size > 0, 'boosting drops pellets');
  g.steer('h', 'nonsense'); g.steer('h', { a: 'x' }); // ignored
}

// crashing into another coil, into the wall, and respawning
{
  const g = make(); g.join('h', 'Host'); g.join('b', 'Bea');
  g.start(); g.food.clear(); g.foodTarget = 0;
  const a = g.snakes.h, b = g.snakes.b;
  place(b, 0, 100, 0);              // a wall of body along y = 100 … pointing right
  b.a = b.want = Math.PI / 2; place(b, 0, -100, Math.PI / 2); // b runs down the x = 0 line
  place(a, -200, 0, 0);              // a heads right into it
  b.want = b.a;
  let t = 0; while (a.alive && t < 3000) { now += 50; g.tick(); t += 50; }
  assert.ok(!a.alive, 'a head that touches another coil crashes');
  assert.strictEqual(g.players.b.kills, 1); assert.strictEqual(g.players.h.deaths, 1);
  assert.ok(g.food.size > 0, 'the crashed coil bursts into pellets');
  const ev = g.events.find(e => e.k === 'crash');
  assert.ok(ev && ev.byName === 'Bea' && ev.name === 'Host');
  const snap = g.snapshotFor('h');
  assert.strictEqual(snap.me.alive, false); assert.strictEqual(snap.me.by, 'Bea');
  run(g, 3100);
  assert.ok(g.snakes.h.alive, 'back after 3 seconds');
  // the wall
  place(g.snakes.h, g.R - 30, 0, 0);
  run(g, 1000);
  assert.ok(!g.snakes.h.alive, 'the arena edge is deadly');
  assert.strictEqual(g.players.h.deaths, 2);
}

// the end of the match, the result, and the views
{
  const g = make(); g.join('h', 'Host'); g.join('b', 'Bea');
  assert.ok(g.setSettings({ minutes: 4 }) === null && g.settings.minutes === 5, 'only the offered lengths');
  g.setSettings({ minutes: 3 }); assert.strictEqual(g.settings.minutes, 3);
  g.start();
  assert.ok(g.setSettings({ minutes: 8 }), 'no changes mid-match');
  g.players.b.best = 80; g.players.b.kills = 2;
  const v = g.viewFor('h');
  assert.strictEqual(v.phase, 'play'); assert.ok(v.board.length === 2 && v.myRank >= 1);
  assert.ok(!JSON.stringify(v).includes('"b"'), 'raw ids stay on the server');
  run(g, 3 * 60000 + 200, 500);
  assert.strictEqual(g.phase, 'final');
  const r = g.result;
  assert.strictEqual(r.standings[0].id, 'b'); assert.deepStrictEqual(r.winners, ['b']);
  assert.ok(r.standings[0].score >= 80 && r.standings[0].place === 1);
  const fv = g.viewFor('h');
  assert.strictEqual(fv.result.winners[0], g.pub('b'));
  g.toLobby(); assert.strictEqual(g.phase, 'lobby');
  assert.strictEqual(g.start(), null); assert.strictEqual(g.matchNo, 2);
  g.toLobby(); assert.strictEqual(g.phase, 'final', 'ending a match early shows the results');
  assert.ok(g.kick(g.pub('h')), "the host can't remove themselves");
  assert.strictEqual(g.kick(g.pub('b')), null); assert.ok(!g.players.b);
}

// a full room of bots plays a whole match
{
  const g = make(); g.join('h', 'Host');
  g.addBots(MAX_PLAYERS, 1);
  assert.strictEqual(Object.keys(g.players).length, MAX_PLAYERS, 'fills to 30');
  assert.ok(g.join('x', 'Late'), 'a 31st player is turned away');
  g.setSettings({ minutes: 3 });
  g.start();
  const t0 = Date.now();
  run(g, 60000);
  const ms = Date.now() - t0;
  const alive = Object.values(g.snakes).filter(s => s.alive).length;
  const longest = Math.max(...Object.values(g.players).map(p => p.best));
  assert.ok(alive >= 20, 'most coils are alive at any time: ' + alive);
  assert.ok(longest > 40, 'bots grow: ' + longest);
  assert.ok(ms < 4000, 'a minute of 30 coils runs fast: ' + ms + 'ms');
  const snap = JSON.stringify(g.snapshotFor('h'));
  assert.ok(snap.length < 30000, 'snapshots stay small: ' + snap.length);
  run(g, 120500, 500);
  assert.strictEqual(g.phase, 'final');
  const rr = g.rankedResult ? g.rankedResult() : g.result;
  assert.ok(rr.standings.every(s => !String(s.id).startsWith('bot:')), 'bots never reach the Hall of Fame');
  console.log(`coil: 30 coils, ${alive} alive after a minute, longest ${longest}, ${ms}ms, snapshot ${snap.length}B`);
}
console.log('coil tests passed');
