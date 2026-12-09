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
  assert.deepStrictEqual(h.g.plan, [...RS.PRE, 'arena']);
  assert.strictEqual(RS.PRE.length, 16);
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
  assert.strictEqual(sizes[0][2], 28); // 14 rounds before the final: 30 → 28 → …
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
  h.g.plan = ['lights', 'bomb', 'tiles', 'obstacle', 'safe', 'arena'];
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
  assert.strictEqual(g.roundNo, g.plan.length);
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

// host picks rounds
{
  const g = new RoyaleGame('r2', 'p0', {});
  assert.deepStrictEqual(g.settings.modes, ['lights', 'bomb', 'tiles', 'glass', 'jump']);
  g.setSettings({ toggle: 'bomb' }); g.setSettings({ toggle: 'safe' }); g.setSettings({ toggle: 'nope' });
  assert.deepStrictEqual(g.settings.modes, ['lights', 'tiles', 'glass', 'jump', 'safe']);
  g.setSettings({ length: 'quick' });
  assert.deepStrictEqual(g.settings.modes, ['lights', 'tiles']);
  g.setSettings({ modes: ['safe', 'glass', 'arena'] });
  assert.deepStrictEqual(g.settings.modes, ['glass', 'safe']);
  g.join('p0', 'A'); g.join('p1', 'B');
  g.setSettings({ modes: [] }); g.start();
  assert.deepStrictEqual(g.plan, ['arena']);
  console.log('royale round picking ok');
}

// glass bridge: the fragile panel breaks and sends you back to the start; the safe one holds and is shown to everyone
{
  const h = game(4, {});
  h.g.start();
  const g = h.g;
  g.plan = ['glass', 'arena']; g.beginRound(1); toPlay(h);
  const [a, b] = g.active(), G = g.round.glass, L = RS.GLASS;
  const x0 = L.x0 + 60, safeY = L.lanes[G.safe[0]], badY = L.lanes[1 - G.safe[0]];
  a.posAt -= 1e6; g.move(a.id, [x0, safeY, 0, 0]);
  b.posAt -= 1e6; g.move(b.id, [x0, badY, 0, 0]);
  const spawnB = b.spawnN;
  h.adv(100);
  assert.ok(!a.out && !b.out, 'nobody is knocked out by a fall');
  assert.ok(b.x < L.startEnd && b.spawnN === spawnB + 1, 'back to the start deck');
  assert.deepStrictEqual(G.proven, [G.safe[0]]);
  assert.deepStrictEqual(G.broken, [1 - G.safe[0]]);
  assert.deepStrictEqual(Object.keys(g.viewFor(a.id).round.glass), ['broken', 'proven'], 'the answers are never sent');
  const fx = g.fx.find(f => f.k === 'glass');
  assert.ok(!fx || fx.id !== b.id, 'effects never carry private ids');
  // stale positions from before the respawn are ignored, a report near the new spot is taken
  const bx = b.x, by = b.y;
  b.posAt -= 1e6; g.move(b.id, [x0, badY, 0, 0]);
  assert.ok(b.x === bx && b.y === by, 'stale report ignored');
  g.move(b.id, [bx + 5, by, 0, 0]);
  assert.ok(b.x === bx + 5 && !b.waitTp);
  // landing in the gap between rows is a fall too
  const c = g.active().find(p => p !== a && p !== b), sc = c.spawnN;
  c.posAt -= 1e6; g.move(c.id, [L.x0 + L.pw + 30, safeY, 0, 0]);
  h.adv(100);
  assert.ok(!c.out && c.spawnN === sc + 1 && c.x < L.startEnd);
  // crossing the finish qualifies; at the end the ones still on the bridge go out
  a.posAt -= 1e6; g.move(a.id, [L.finish + 20, 350, 0, 0]);
  h.adv(100);
  assert.ok(a.q);
  console.log('royale glass ok');
}

// jump or die: the bar knocks out anyone standing in its path, jumpers survive
{
  const h = game(3, {});
  h.g.start();
  const g = h.g, J = RS.JUMP;
  g.plan = ['jump', 'arena']; g.beginRound(1); toPlay(h);
  const [a, b, c] = g.active();
  // put a and b on the bar's path a little ahead of it, b jumping; c safely behind
  const ahead = RS.jumpAngle(150) + 0.02, behind = ahead + Math.PI * 0.8;
  for (const [p, ang, z] of [[a, ahead, 0], [b, ahead, 30], [c, behind, 0]]) { p.posAt -= 1e6; g.move(p.id, [J.cx + Math.cos(ang) * 200, J.cy + Math.sin(ang) * 200, z, 0]); }
  h.adv(100); // prevT = 100
  for (const p of [a, b, c]) g.move(p.id, [p.x, p.y, p.z, 0]);
  h.adv(200);
  assert.ok(a.out, 'swept');
  assert.ok(!b.out, 'jumped');
  assert.ok(!c.out, 'not reached yet');
  console.log('royale jump ok');
}

// king of the hill: time in the zone fills your meter, sharing it halves the speed, a full meter qualifies
{
  const h = game(4, {});
  h.g.start();
  const g = h.g;
  g.plan = ['hill', 'arena']; g.beginRound(1); toPlay(h);
  const [a, b, c] = g.active();
  const place = (p, x, y) => { p.posAt -= 1e6; g.move(p.id, [x, y, 0, 0]); };
  const z = () => RS.hillAt(g.round.seed, h.now() - g.round.t0);
  const sec = () => { for (let i = 0; i < 10; i++) h.adv(100); };
  place(a, z().x, z().y); place(c, 30, 30);
  sec();
  assert.ok(a.prog >= 900 && a.prog <= 1100, 'alone: full speed ' + a.prog);
  assert.strictEqual(c.prog, 0, 'outside: nothing');
  place(b, z().x + 10, z().y); const before = a.prog;
  sec();
  assert.ok(a.prog - before <= 600 && b.prog > 0, 'shared: half speed');
  // the meter shows in the position stream, in tenths of a second
  assert.strictEqual(g.positions().find(e => e[0] === g.pub(a.id))[6], Math.floor(a.prog / 100));
  for (let i = 0; i < 200 && !a.q; i++) { const q = z(); g.move(a.id, [q.x, q.y, 0, 0]); g.move(b.id, [b.x, b.y, 0, 0]); g.move(c.id, [c.x, c.y, 0, 0]); h.adv(100); }
  assert.ok(a.q, 'full meter qualifies');
  // the zone moves around over the round
  const p0 = RS.hillAt(5, 0), p1 = RS.hillAt(5, RS.HILL.hold + RS.HILL.move + 10);
  assert.ok(Math.hypot(p0.x - p1.x, p0.y - p1.y) > 1 && RS.hillAt(5, RS.HILL.hold + 100).moving);
  console.log('royale hill ok');
}

// coin rush: walking over a coin collects it and a new one appears; a dive knocks one loose; 8 coins qualify
{
  const h = game(3, {});
  h.g.start();
  const g = h.g;
  g.plan = ['coins', 'arena']; g.beginRound(1); toPlay(h);
  const [a, b] = g.active(), r = g.round, n = r.coins.length;
  assert.ok(n >= 10);
  const c0 = r.coins[0];
  a.posAt -= 1e6; g.move(a.id, [c0.x, c0.y, 0, 0]);
  h.adv(100);
  assert.strictEqual(a.prog, 1);
  assert.strictEqual(r.coins.length, n, 'a new coin replaces it');
  assert.ok(!r.coins.some(c => c.id === c0.id));
  assert.deepStrictEqual(Object.keys(g.posExtra()), ['c']);
  // b dives into a: a drops a coin
  b.posAt -= 1e6; g.move(b.id, [a.x - 30, a.y, 0, 0]); b.f = 0;
  g.act(b.id);
  assert.strictEqual(a.prog, 0);
  assert.strictEqual(r.coins.length, n + 1);
  // collect up to the goal
  for (let i = 0; i < 40 && !a.q; i++) { const c = r.coins.find(c => Math.hypot(c.x - b.x, c.y - b.y) > 80); a.posAt -= 1e6; g.move(a.id, [c.x, c.y, 0, 0]); g.move(b.id, [b.x, b.y, 0, 0]); h.adv(100); }
  assert.ok(a.q && a.prog === RS.COIN.goal);
  console.log('royale coins ok');
}

// meteor shower: a meteor knocks out whoever is under it when it lands, jumping or not
{
  const h = game(4, {});
  h.g.start();
  const g = h.g;
  g.plan = ['meteor', 'arena']; g.beginRound(1); toPlay(h);
  const [a, b, c, d] = g.active(), [t, x, y, rad] = g.round.lay.meteors[0];
  assert.deepStrictEqual(g.round.lay.meteors, RS.meteors(g.round.seed), 'every browser sees the same meteors');
  const far = (x + 600) % RS.FIELD.w;
  a.posAt -= 1e6; g.move(a.id, [x, y, 0, 0]);
  b.posAt -= 1e6; g.move(b.id, [x + rad * 0.5, y, 40, 0]);
  c.posAt -= 1e6; g.move(c.id, [far, (y + 400) % RS.FIELD.h, 0, 0]);
  d.posAt -= 1e6; g.move(d.id, [(far + 300) % RS.FIELD.w, (y + 400) % RS.FIELD.h, 0, 0]);
  for (let ms = 0; ms < t + 100; ms += 100) { for (const p of [a, b, c, d]) if (!p.out) g.move(p.id, [p.x, p.y, p.z, 0]); h.adv(100); }
  assert.ok(a.out && b.out, 'squashed ' + JSON.stringify([a.out, b.out, a.x, a.y, b.x, b.y, x, y, rad, g.phase]));
  assert.ok(!c.out || g.round.lay.meteors.slice(1).some(m => m[0] <= t + 100), 'far away is safe');
  const M = RS.meteors(9);
  assert.ok(M[M.length - 1][0] > 90000 && M.every((m, i) => !i || m[0] > M[i - 1][0]));
  console.log('royale meteor ok');
}

// a helper: start a round of one mode with n players and return the game, the harness and the players
const roundOf = (mode, n) => { const h = game(n, {}); h.g.start(); h.g.plan = [mode, 'arena']; h.g.beginRound(1); toPlay(h); return [h.g, h, h.g.active()]; };
const put = (g, p, x, y, z = 0) => { p.posAt -= 1e6; g.move(p.id, [x, y, z, 0]); };
const hold = (g, ps) => { for (const p of ps) if (!p.out) g.move(p.id, [p.x, p.y, p.z, 0]); };

// don't stop running: the wall catches whoever falls behind, pits swallow whoever walks in
{
  const [g, h, [a, b, c, d]] = roundOf('run', 4);
  const T = g.round.lay.track, pit = T.find(o => o.k === 'pit');
  assert.deepStrictEqual(T, RS.runTrack(g.round.seed));
  for (const [i, o] of T.entries()) if (i) assert.ok(o.x - T[i - 1].x >= 260, 'room between obstacles');
  for (const o of T) if (o.k === 'pit') assert.ok(o.w < 136, 'every pit can be jumped');
  put(g, a, pit.x + pit.w / 2, pit.y + pit.h / 2);         // in a pit
  put(g, b, pit.x + pit.w / 2, pit.y + pit.h / 2, 30);     // jumping over it
  put(g, c, RS.RUN.start + 100, 350); put(g, d, RS.RUN.start + 120, 350);
  h.adv(100);
  assert.ok(a.out && !b.out, 'the pit takes walkers, not jumpers');
  put(g, b, RS.RUN.start + 140, 350);
  // stand still: the wall comes for everyone and the round ends
  for (let i = 0; i < 300 && g.phase === 'play'; i++) { hold(g, [b, c, d]); h.adv(100); }
  assert.ok(g.phase === 'results' && g.feed.some(f => f.text.includes('caught by the wall')));
  // a crate stops a runner, a hurdle stops one that does not jump
  const crate = T.find(o => o.k === 'crate'), hurdle = T.find(o => o.k === 'hurdle');
  const bc = { x: crate.x + 5, y: crate.y + crate.h / 2, z: 0 }; RS.runCollide(T, bc);
  assert.ok(bc.x <= crate.x - RS.R || bc.x >= crate.x + crate.w + RS.R || bc.y <= crate.y - RS.R || bc.y >= crate.y + crate.h + RS.R);
  const bh = { x: hurdle.x + 3, y: 300, z: 0 }; assert.strictEqual(RS.runCollide(T, bh), 'hit');
  const bj = { x: hurdle.x + 3, y: 300, z: 30 }; assert.strictEqual(RS.runCollide(T, bj), null);
  console.log('royale run ok');
}

// human bowling: a ball knocks out whoever is in its line; small ones can be jumped
{
  const [g, h, [a, b, c, d]] = roundOf('bowl', 4);
  const B = g.round.lay.balls, ball = B[0], t = ball.t + (ball.len / 2) / ball.v * 1000, at = RS.bowlAt(ball, t);
  assert.ok(at && at.x >= 0 && at.x <= RS.BOWL.w && at.y >= 0 && at.y <= RS.BOWL.h, 'the ball crosses the lane');
  assert.strictEqual(RS.bowlAt(ball, ball.t - 1), null);
  g.round.lay.balls = [ball]; // only this ball, so one rolling past the corners can't end the round first
  put(g, a, at.x, at.y); put(g, b, 40, 40); put(g, c, RS.BOWL.w - 40, 40); put(g, d, 40, RS.BOWL.h - 40);
  for (let ms = 0; ms < t; ms += 100) { hold(g, [a, b, c, d]); h.adv(100); }
  h.adv(100);
  assert.ok(a.out && g.feed.some(f => f.text.includes(a.name + ' got bowled over')));
  const small = B.find(x => x.r < 50);
  assert.ok(small, 'some balls are small enough to jump');
  console.log('royale bowl ok');
}

// avalanche: boulders and logs knock you out (jump the logs), and sliding into the snow does too
{
  const [g, h, [a, b, c, d]] = roundOf('avalanche', 4);
  const R0 = g.round.lay.rocks, log = R0.find(o => o.log);
  g.round.lay.rocks = [log]; // only the log, so a stray boulder can't decide the test
  const t = log.t + 700, at = RS.avaAt(log, t);
  put(g, a, at.x + log.w / 2, at.y + 50); put(g, b, at.x + log.w / 2 + 30, at.y + 50, 40);
  put(g, c, 600, RS.AVA.h - 60); put(g, d, 600, 200);
  h.adv(100);
  assert.ok(c.out, 'buried in the snow');
  for (let ms = 100; ms < t + 400; ms += 100) {
    hold(g, [d]);
    // keep a and b exactly where the log will be, b in the air
    for (const [p, z] of [[a, 0], [b, 40]]) if (!p.out) { const q = RS.avaAt(log, h.now() - g.round.t0 + 100); if (q) { p.posAt -= 1e6; g.move(p.id, [q.x + log.w / 2 + (p === b ? 30 : 0), q.y, z, 0]); } }
    h.adv(100);
  }
  assert.ok(a.out, 'flattened');
  assert.ok(!b.out || !g.feed.some(f => f.text.includes(b.name + ' was flattened')), 'jumping clears a log');
  console.log('royale avalanche ok');
}

// hook arena: the hook pulls the first player in line toward the thrower; the lava pit and the edge knock out
{
  const [g, h, [a, b, c, d]] = roundOf('hook', 4);
  const H = RS.HOOK;
  put(g, a, H.cx + 300, H.cy); a.f = 0;
  put(g, b, H.cx + 500, H.cy); put(g, c, H.cx + 600, H.cy + 5);
  put(g, d, H.cx - 300, H.cy);
  g.knocks = []; g.fx = [];
  g.act(a.id);
  assert.strictEqual(g.knocks.length, 1, 'only the first in line');
  assert.strictEqual(g.knocks[0].id, g.pub(b.id));
  assert.ok(g.knocks[0].vx < 0, 'pulled toward the thrower');
  assert.ok(g.fx[0].k === 'hook' && g.fx[0].hit);
  g.act(a.id); assert.strictEqual(g.knocks.length, 1, 'cooldown');
  put(g, b, H.cx + 20, H.cy); put(g, c, H.cx + H.r + 40, H.cy);
  h.adv(100);
  assert.ok(b.out && c.out && !a.out && !d.out);
  assert.ok(RS.hookPit(100000) > RS.hookPit(0));
  console.log('royale hook ok');
}

// pixel detective: lock an answer on a pad with DIVE; right answers score more when faster; best scores go through
{
  const h = game(4, {});
  h.g.start();
  const g = h.g, stay = () => { for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]); };
  g.plan = ['pixel', 'pixel', 'arena']; g.beginRound(1); toPlay(h);
  const X = g.round.pix, [a, b, c, d] = g.active();
  assert.strictEqual(X.qs.length, RS.PIXEL.count);
  assert.ok(X.qs.every(q => q.opts.length === 4 && new Set(q.opts).size === 4 && q.ans >= 0));
  let v = g.viewFor(a.id).round.pix;
  assert.strictEqual(v.ans, null, 'the answer stays hidden while players guess');
  // too early: before the picture is up nothing locks
  const pad = i => RS.PIXEL.pads[i], on = (p, i) => { p.posAt -= 1e6; g.move(p.id, [pad(i).x + 100, pad(i).y + 100, 0, 0]); };
  on(a, X.qs[0].ans); g.act(a.id); assert.ok(!X.locks[a.id]);
  while (h.now() < X.askAt + 1000) { stay(); h.adv(100); }
  on(a, X.qs[0].ans); g.act(a.id);
  on(b, (X.qs[0].ans + 1) % 4); g.act(b.id);
  h.adv(100); on(b, X.qs[0].ans); g.act(b.id);
  assert.strictEqual(X.locks[b.id].pad, (X.qs[0].ans + 1) % 4, 'one guess per picture');
  c.posAt -= 1e6; g.move(c.id, [700, 520, 0, 0]); g.act(c.id); assert.ok(!X.locks[c.id], 'not on a pad');
  assert.strictEqual(g.viewFor(a.id).round.pix.mine, X.qs[0].ans);
  while (!X.revealed) { stay(); h.adv(100); }
  v = g.viewFor(a.id).round.pix;
  assert.strictEqual(v.ans, X.qs[0].ans);
  assert.ok(a.prog > 180 && a.prog <= 200, 'fast and right: ' + a.prog);
  assert.strictEqual(b.prog, 0);
  assert.strictEqual(v.gain, a.prog);
  // d answers the second picture late and right
  while (X.i < 1 || h.now() < X.askAt + 9000) { stay(); h.adv(100); }
  on(d, X.qs[1].ans); g.act(d.id);
  while (g.phase === 'play') { stay(); h.adv(100); }
  assert.ok(d.prog > 100 && d.prog < 125);
  assert.strictEqual(g.phase, 'results');
  const q = g.round.result.q;
  assert.strictEqual(q.length, g.round.keep);
  assert.deepStrictEqual(q.slice(0, 2), [a.id, d.id], 'the best scores go through first');
  console.log('royale pixel ok');
}

// virus outbreak: touch spreads it, a cure vial heals the next infected you touch, the still-infected go out
{
  const h = game(6, {});
  h.g.start();
  const g = h.g, stay = () => { for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]); };
  g.plan = ['virus', 'arena']; g.beginRound(1); toPlay(h);
  const r = g.round, inf = g.active().filter(p => p.inf);
  assert.strictEqual(inf.length, 1);
  const z = inf[0], [s1, s2] = g.active().filter(p => !p.inf);
  const put = (p, x, y) => { p.posAt -= 1e6; g.move(p.id, [x, y, 0, 0]); };
  h.adv(1600); stay();
  put(z, 300, 300); put(s1, 310, 300); stay(); h.adv(100);
  assert.ok(s1.inf, 'touch spreads the virus');
  assert.ok(g.positions().find(e => e[0] === g.pub(s1.id))[5] & 1);
  // s2 grabs a cure and heals s1
  while (!r.coins.length) { stay(); h.adv(100); }
  const c = r.coins[0]; put(s2, c.x, c.y); stay(); h.adv(100);
  assert.ok(s2.cure && !r.coins.some(x => x.id === c.id));
  assert.ok(g.positions().find(e => e[0] === g.pub(s2.id))[5] & 16);
  h.adv(1000); put(z, 1300, 900); put(s1, 600, 600); put(s2, 612, 600); stay(); h.adv(100);
  assert.ok(!s1.inf && !s2.cure, 'the cure heals the infected player');
  // cure the last one too: the virus mutates onto someone after a few seconds
  z.inf = false; h.adv(100); stay(); h.adv(3100);
  assert.strictEqual(g.active().filter(p => p.inf).length, 1, 'the virus mutates');
  for (const p of g.active()) { p.inf = p === z; p.infAt = h.now(); }
  while (g.phase === 'play') { stay(); h.adv(100); }
  assert.ok(z.out, 'still infected at the end: out');
  assert.ok(!s1.out && !s2.out);
  console.log('royale virus ok');
}

// bots: the host fills the room with computer players who play every mini-game on their own
{
  const h = game(1, {});
  const g = h.g;
  assert.strictEqual(g.addBots(5), null);
  assert.strictEqual(g.bots.length, 5);
  assert.ok(g.bots.every(b => b.name.startsWith('🤖 ') && RS.HEROES.includes(b.hero) && b.connected));
  assert.strictEqual(new Set(g.bots.map(b => b.name)).size, 5, 'different names');
  g.setBotSkill('hard'); assert.ok(g.bots.every(b => b.bot.skill === 0.9));
  g.setBotSkill('nonsense'); assert.strictEqual(g.settings.botSkill, 'hard');
  assert.ok(g.viewFor('p0').players.filter(p => p.bot).length === 5);
  assert.strictEqual(g.addBots(100), null); assert.strictEqual(Object.keys(g.players).length, 30, 'never past 30');
  assert.ok(g.addBots(1));
  g.removeBots(); assert.strictEqual(g.bots.length, 0);
  g.addBots(7);
  // every mini-game, bots only (the person stands still out of the way): each round ends and something happened
  const human = g.players.p0;
  for (const mode of [...RS.PRE, 'arena']) {
    g.phase = 'lobby'; g.start(); g.plan = [mode, 'arena']; g.beginRound(1); toPlay(h);
    const startX = Object.fromEntries(g.bots.map(b => [b.id, b.x]));
    let guard = 0, moved = false;
    while (g.phase === 'play' && guard++ < 3000) {
      if (g.isActive(human)) g.move('p0', [human.x, human.y, 0, 0]);
      h.adv(100);
      if (!moved) moved = g.bots.some(b => b.inRound && Math.abs(b.x - startX[b.id]) > 50);
    }
    assert.ok(guard < 3000, mode + ' ends');
    assert.ok(moved, mode + ': the bots move');
    const r = g.round, any = r.order.length + r.outs.length;
    assert.ok(any > 0 || g.phase === 'final', mode + ': someone qualified or went out');
  }
  // bots never reach the Hall of Fame
  g.phase = 'lobby'; g.start();
  for (let i = 0; i < 40000 && g.phase !== 'final'; i++) { if (g.isActive(human)) g.move('p0', [human.x, human.y, 0, 0]); h.adv(100); }
  assert.strictEqual(g.phase, 'final');
  const ranked = g.rankedResult();
  assert.ok(ranked.standings.every(s => s.id === 'p0') && ranked.winners.every(id => id === 'p0'));
  assert.ok(g.result.standings.length === 8);
  console.log('royale bots ok', g.result.standings[0].name);
}

// score mode: everyone plays every round, points decide
{
  const h = game(4, { win: 'points' });
  h.g.setSettings({ modes: ['lights', 'tiles'] });
  assert.strictEqual(h.g.start(), null);
  const g = h.g;
  assert.strictEqual(g.round.keep, 4);
  toPlay(h);
  const [a, b, c, d] = ids(g);
  // a then b finish, c and d do not
  a.posAt -= 1e6; g.move(a.id, [g.round.lay.finish + 5, a.y, 0, 0]); h.adv(100);
  b.posAt -= 1e6; g.move(b.id, [g.round.lay.finish + 5, b.y, 0, 0]); h.adv(100);
  c.posAt -= 1e6; g.move(c.id, [c.x + 300, c.y, 0, 0]);
  h.now(); for (let i = 0; i < 900 && g.phase === 'play'; i++) { for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]); h.adv(100); }
  assert.strictEqual(g.phase, 'results');
  assert.deepStrictEqual([a, b, c, d].map(p => p.points), [12, 10, 8, 7]);
  // everyone plays round 2, even though c and d did not finish
  h.adv(RESULTS_MS);
  assert.strictEqual(g.round.mode, 'tiles');
  assert.strictEqual(g.round.startCount, 4);
  assert.strictEqual(g.round.keep, 1);
  // play out tiles and the final with everyone standing still: the engine still ends with a winner by points
  for (let i = 0; i < 6000 && g.phase !== 'final'; i++) { for (const p of g.active()) g.move(p.id, [p.x, p.y, 0, 0]); h.adv(100); }
  assert.strictEqual(g.phase, 'final');
  const r = g.result;
  assert.ok(r.points);
  assert.strictEqual(r.standings.length, 4);
  for (let i = 1; i < 4; i++) assert.ok(r.standings[i - 1].score >= r.standings[i].score);
  assert.deepStrictEqual(r.winners, r.standings.filter(s => s.place === 1).map(s => s.id));
  console.log('royale score mode ok', r.standings.map(s => s.score).join(','));
}
