const assert = require('assert');
const { RoyaleGame, RS, INTRO_MS, COUNT_MS, RESULTS_MS } = require('../lib/royale');

function game(n, opts) {
  let t = 1e6;
  const g = new RoyaleGame('r1', 'p0', opts);
  g.clock = () => t;
  for (let i = 0; i < n; i++) assert.strictEqual(g.join('p' + i, 'P' + i), null);
  return { g, adv: ms => { t += ms; return g.tick(); }, now: () => t };
}
const toPlay = h => { h.adv(INTRO_MS); h.adv(COUNT_MS); assert.strictEqual(h.g.phase, 'play'); };
const ids = (g, f = () => true) => Object.values(g.players).filter(f);

// geometry
{
  assert.strictEqual(RS.hexes.length, 169);
  for (const [i, h] of RS.hexes.entries()) assert.strictEqual(RS.hexAt(h.x + 10, h.y - 8), i);
  assert.strictEqual(RS.hexAt(0, 0), -1);
  assert.strictEqual(RS.cellAt(10, 10), 0); assert.strictEqual(RS.cellAt(849, 849), 24); assert.strictEqual(RS.cellAt(-1, 5), -1);
  const c = RS.course(42), c2 = RS.course(42);
  assert.deepStrictEqual(c, c2);
  assert.strictEqual(c.sections.length, 6);
  const b = { x: 200, y: 350, z: 0, kx: 0, ky: 0 };
  assert.strictEqual(RS.courseCollide(c, b, 0), null); // the start area is clear
  const s = RS.lightSchedule(7);
  assert.strictEqual(RS.lightAt(s, 0).s, 'g');
  assert.strictEqual(RS.lightAt(s, s[2][0] + 5).s, 'r');
  assert.strictEqual(RS.arenaRadius(0), 620); assert.strictEqual(RS.arenaRadius(200000), 0);
  console.log('royale geometry ok');
}

// a whole tournament: everyone sits still, the engine still finishes with one champion
{
  const h = game(30, { length: 'full' });
  assert.strictEqual(h.g.start(), null);
  assert.deepStrictEqual(h.g.plan, ['lights', 'bomb', 'tiles', 'obstacle', 'safe', 'arena']);
  const sizes = [];
  for (let guard = 0; guard < 20000 && h.g.phase !== 'final'; guard++) {
    if (h.g.phase === 'intro' && !sizes.some(x => x[3] === h.g.roundNo)) sizes.push([h.g.round.mode, h.g.round.startCount, h.g.round.keep, h.g.roundNo]);
    // keep reports coming so nobody counts as gone
    for (const p of ids(h.g, p => h.g.isActive(p))) h.g.move(p.id, [p.x, p.y, 0, 0]);
    h.adv(100);
  }
  assert.strictEqual(h.g.phase, 'final');
  // nobody ran, so only 2 got through round 1 and the rounds in between are skipped
  assert.deepStrictEqual(sizes.map(s => s[0]), ['lights', 'arena']);
  assert.strictEqual(sizes[0][2], 25);
  const r = h.g.result;
  assert.strictEqual(r.standings.length, 30);
  assert.ok(r.winners.length >= 1);
  assert.deepStrictEqual(r.standings.map(s => s.place).filter(p => p === 1).length, r.winners.length);
  assert.strictEqual(new Set(r.standings.map(s => s.id)).size, 30);
  console.log('royale tournament ok', sizes.map(s => s[1]).join('→'));
}

// the planned field size per round: 30 → 25 → 20 → 15 → 10 → final of 6
{
  const h = game(30, { length: 'full' });
  h.g.start();
  const keeps = [];
  let alive = 30;
  for (let n = 1; n <= 6; n++) {
    ids(h.g).forEach((p, i) => { p.alive = i < alive; });
    h.g.beginRound(n);
    keeps.push(h.g.round.keep);
    alive = h.g.round.keep;
  }
  assert.deepStrictEqual(keeps, [25, 20, 15, 10, 6, 1]);
  console.log('royale plan ok');
}

// red light: the first across the line qualify, moving on red is out
{
  const h = game(4, { length: 'quick' });
  h.g.start(); toPlay(h);
  const g = h.g, [a, b, c, d] = ids(g);
  assert.strictEqual(g.round.mode, 'lights');
  const sched = g.round.lay.sched, red = sched.find(x => x[1] === 'r')[0];
  // a sprints to the line during the first green (reports in small steps)
  for (let i = 0; i < 20; i++) { a.posAt -= 1000; g.move(a.id, [a.x + 200, a.y, 0, 0]); }
  h.adv(100);
  assert.ok(a.q, 'a qualified');
  // jump to red; b keeps moving
  h.adv(red + 500 - 100);
  for (const p of [b, c, d]) g.move(p.id, [p.x, p.y, 0, 0]);
  h.adv(100);
  g.move(b.id, [b.x + 40, b.y, 0, 0]); g.move(c.id, [c.x, c.y, 0, 0]); g.move(d.id, [d.x, d.y, 0, 0]);
  h.adv(100);
  assert.ok(b.out, 'b moved on red');
  assert.ok(!c.out && !d.out);
  console.log('royale red light ok');
}

// bomb tag: touching passes the bomb, the holder blows up
{
  const h = game(3, { length: 'full', order: 'classic' });
  h.g.start();
  // skip the first round by finishing it
  toPlay(h);
  const g = h.g;
  for (const p of ids(g)) { p.posAt -= 1e6; g.move(p.id, [g.round.lay.finish + 5, p.y, 0, 0]); }
  h.adv(100);
  assert.strictEqual(g.phase, 'results');
  assert.strictEqual(g.round.result.q.length, 2);
  h.adv(RESULTS_MS);
  // two players left: rounds that cannot knock anyone out are skipped, straight to the final
  assert.strictEqual(g.round.mode, 'arena');
  assert.strictEqual(g.roundNo, 6);
  assert.ok(g.feed.some(f => /skipped/.test(f.text)));
  console.log('royale skip to final ok');
}
{
  const h = game(8, { length: 'standard' });
  h.g.start();
  const g = h.g;
  g.plan = ['bomb', 'arena']; g.roundNo = 0; g.beginRound(1); toPlay(h);
  const holder = g.active().find(p => p.bomb), other = g.active().find(p => !p.bomb);
  assert.ok(holder && other);
  h.adv(500);
  for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]);
  other.x = holder.x + 20; other.y = holder.y;
  h.adv(100);
  assert.ok(other.bomb && !holder.bomb, 'bomb passed');
  for (let i = 0; i < 230; i++) { for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]); h.adv(100); }
  assert.ok(other.out, 'holder blew up');
  console.log('royale bomb ok');
}

// falling tiles: standing still drops you through both floors
{
  const h = game(4, {});
  h.g.start();
  const g = h.g;
  g.plan = ['tiles', 'arena']; g.beginRound(1); toPlay(h);
  const [a] = g.active();
  for (let i = 0; i < 25; i++) { for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]); h.adv(100); }
  assert.ok(a.out || g.phase === 'results', 'fell through');
  console.log('royale tiles ok');
}

// arena: dive knocks others, falling off ends it, a crown and standings come out
{
  const h = game(3, {});
  h.g.start();
  const g = h.g;
  g.plan = ['arena']; g.beginRound(1); toPlay(h);
  const [a, b, c] = g.active();
  b.x = a.x + 40; b.y = a.y; a.f = 0;
  g.act(a.id);
  assert.strictEqual(g.knocks.length, 1);
  assert.strictEqual(g.knocks[0].id, g.pub(b.id));
  b.posAt -= 1e6; g.move(b.id, [0, 0, 0, 0]);
  c.posAt -= 1e6; g.move(c.id, [1400, 0, 0, 0]);
  h.adv(100);
  assert.strictEqual(g.phase, 'final');
  assert.deepStrictEqual(g.result.winners, [a.id]);
  assert.strictEqual(g.result.standings[0].id, a.id);
  const v = g.viewFor(a.id);
  assert.ok(!JSON.stringify(v).includes('"p0"') && !JSON.stringify(v).includes('"p1"'), 'no private ids in the view');
  console.log('royale arena ok');
}

// speed checks: a report too far away is pulled back
{
  const h = game(2, {});
  h.g.start(); toPlay(h);
  const g = h.g, [a] = g.active(), x0 = a.x;
  h.adv(50);
  g.move(a.id, [x0 + 2000, a.y, 0, 0]);
  assert.ok(a.x - x0 < 200, 'teleport refused');
  console.log('royale anti-teleport ok');
}
