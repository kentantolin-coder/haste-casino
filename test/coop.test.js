// Better Together: the physics limits the puzzles rely on, the server's rules, and a full run through every
// level by two simulated players who move with the same physics the browser uses.
const assert = require('assert');
const CS = require('../public/coop-shared.js');
const { CoopGame } = require('../lib/coop');
const { T, P } = CS;

// ---- physics limits: a 3-tile wall needs a boost, a 4-tile one needs crate and head
{
  const lv = CS.parse(0), W = CS.world(lv);
  const jumpFrom = (feetY, extra) => {
    const pl = CS.fresh(3 * T, feetY - P.H);
    let top = pl.y;
    for (let f = 0; f < 90; f++) { CS.step(pl, { j: true, jp: f === 0 }, W, 1 / 60, [], extra ? [{ x: pl.x - 4, y: feetY, w: 28 }] : []); top = Math.min(top, pl.y); }
    return feetY - P.H - top;
  };
  const h = jumpFrom(12 * T);
  assert.ok(h > 2 * T + 10 && h < 3 * T - 6, 'a jump clears 2 tiles but not 3: ' + h);
  assert.ok(h + P.H > 3 * T + 12, "off a partner's head clears 3 tiles");
  assert.ok(h + T < 4 * T - 6, 'a crate alone does not clear 4 tiles');
  assert.ok(h + T + P.H > 4 * T + 12, 'crate and head clear 4 tiles');
  console.log('coop physics ok (jump ' + h.toFixed(1) + 'px)');
}

// ---- a scripted run: two simulated browsers drive the real server game
function makeRun() {
  const g = new CoopGame('c1', 'h');
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host'); g.join('f', 'Friend');
  assert.strictEqual(g.roles.lumo, 'h'); assert.strictEqual(g.roles.fen, 'f');
  const ids = { lumo: 'h', fen: 'f' };
  const me = {}, n = { lumo: 0, fen: 0 };
  const input = { lumo: {}, fen: {} };
  let frame = 0;
  const handle = () => {
    for (const e of g.events.splice(0)) {
      for (const r of ['lumo', 'fen']) if (e.to === g.pub(ids[r])) {
        if (e.k === 'spawn') { me[r] = CS.fresh(e.x, e.y); n[r] = e.n; }
        if (e.k === 'yank') { const v = CS.yankVelocity(me[r], e.x, e.y); Object.assign(me[r], { vx: v.vx, vy: v.vy, fly: v.t }); }
      }
    }
  };
  assert.strictEqual(g.start(), null);
  handle();
  const sim = () => {
    frame++;
    if (!g.lv) { now += 1000 / 60; if (frame % 3 === 0) { g.tick(); handle(); } return; }
    const st = g.positions();
    const W = CS.world(g.lv, { open: st.o, broken: st.b, grown: g.grown });
    for (const r of ['lumo', 'fen']) {
      const o = r === 'lumo' ? 'fen' : 'lumo', inp = input[r];
      const boxes = g.crates.filter(c => !c.by).map(c => ({ x: c.x, y: c.y, w: T, h: T }));
      CS.step(me[r], { ...inp, jp: inp.jp }, W, 1 / 60, boxes, [{ x: me[o].x - 2, y: me[o].y, w: P.W + 4 }]);
      inp.jp = false;
      g.move(ids[r], { ...me[r], f: me[r].face, c: me[r].climb, n: n[r] });
      const hz = CS.hazard(me[r], W, st.ink);
      if (hz) { g.die(ids[r]); handle(); }
    }
    now += 1000 / 60;
    if (frame % 3 === 0) { g.tick(); handle(); }
  };
  const cx = r => me[r].x + P.W / 2;
  const until = (cond, max, label) => { for (let i = 0; i < max; i++) { if (cond()) return; sim(); } assert.fail('timed out: ' + label + ' at ' + JSON.stringify({ lumo: [cx('lumo') / T, me.lumo.y / T], fen: [cx('fen') / T, me.fen.y / T], phase: g.phase, level: g.level })); };
  const stop = r => { input[r] = {}; };
  // walk to the middle of tile tx, hopping over steps; several characters at once with goAll
  const goAll = (targets, label = '') => {
    const st = {};
    for (const r of Object.keys(targets)) st[r] = { stuck: 0, lastX: cx(r), done: false };
    until(() => {
      for (const [r, tx] of Object.entries(targets)) {
        const s = st[r], d = (tx + 0.5) * T - cx(r);
        if (Math.abs(d) < 3 && me[r].ground && Math.abs(me[r].vx) < 1) { stop(r); s.done = true; continue; }
        s.done = false;
        const brake = (me[r].vx * me[r].vx) / (2 * P.ACC) + 1; // let go early enough to stop on the spot
        input[r] = { l: d < -brake, r: d > brake, j: input[r].j && !me[r].ground };
        if (Math.abs(cx(r) - s.lastX) < 0.5 && me[r].ground && Math.abs(d) >= 3) { if (++s.stuck > 4) { input[r].j = true; input[r].jp = true; s.stuck = 0; } } else s.stuck = 0;
        s.lastX = cx(r);
      }
      return Object.values(st).every(s => s.done);
    }, 1500, `go ${JSON.stringify(targets)} ${label}`);
    settle();
  };
  const go = (r, tx, label) => goAll({ [r]: tx }, label);
  const settle = (f = 12) => { for (let i = 0; i < f; i++) sim(); };
  const jump = (r, dir, frames = 40) => { input[r] = { l: dir < 0, r: dir > 0, j: true, jp: true }; for (let i = 0; i < frames; i++) { sim(); if (i > 5 && me[r].ground) break; } stop(r); settle(); };
  const hop = r => { input[r] = { j: true, jp: true }; until(() => me[r].vy > 0, 60, 'apex'); stop(r); until(() => me[r].ground, 90, r + ' lands'); settle(); };
  const power = r => { g.power(ids[r]); handle(); settle(6); };
  const climb = (r, toY, dir) => {
    input[r] = { u: true };
    until(() => me[r].y + P.H < toY, 400, r + ' climb');
    input[r] = { u: true, r: dir > 0, l: dir < 0 };
    until(() => me[r].ground, 200, r + ' step off vine');
    stop(r); settle();
  };
  const onHead = (r, o) => { go(r, Math.floor(cx(o) / T)); hop(r); assert.ok(Math.abs(me[r].y + P.H - me[o].y) < 2, r + ' stands on ' + o + "'s head"); };
  const wait = ms => { for (let i = 0; i < ms / (1000 / 60); i++) sim(); };
  return { g, me, go, goAll, jump, hop, power, climb, onHead, wait, until, settle, cx, input, stop };
}

{
  const R = makeRun(), { g, me, go, goAll, jump, power, climb, onHead, wait, until } = R;
  // ---- level 1: First Light
  go('fen', 19); go('lumo', 17);
  onHead('lumo', 'fen');
  jump('lumo', 1);
  go('lumo', 26); // the switch opens gate A
  assert.ok(g.positions().o.A, 'gate A opens');
  go('fen', 30); go('lumo', 32);
  power('lumo'); assert.ok(g.crates[0].by === 'lumo', 'Lumo lifts the crate');
  go('lumo', 34); power('lumo'); R.settle(20);
  assert.ok(!g.crates[0].by && Math.floor(g.crates[0].x / T) === 35, 'crate put down on the switch');
  assert.ok(g.positions().o.B, 'the crate holds gate B open');
  go('lumo', 52); go('fen', 56);
  power('fen'); assert.deepStrictEqual(g.grown, [0], 'Fen grows the vine');
  go('lumo', 57); climb('lumo', 3 * T, 1);
  go('fen', 57); climb('fen', 3 * T, 1);
  go('lumo', 65); go('fen', 66);
  until(() => g.phase === 'clear', 30, 'level 1 clear');
  console.log('coop level 1 ok', (g.times[0].ms / 1000).toFixed(1) + 's');
  wait(5200); assert.strictEqual(g.level, 1);

  // ---- level 2: Bramble Bridges
  go('fen', 7); power('fen');
  go('lumo', 18); go('fen', 21);
  go('lumo', 38); wait(3600); go('fen', 39);
  assert.strictEqual(g.cp, 1, 'second flag reached');
  go('fen', 40); go('lumo', 38);
  onHead('lumo', 'fen');
  if (process.env.DBG) console.log('on head', R.cx('lumo') / T, (me.lumo.y + P.H) / T, 'fen', R.cx('fen') / T, (me.fen.y + P.H) / T);
  jump('lumo', 1, 60);
  if (process.env.DBG) console.log('after jump', R.cx('lumo') / T, (me.lumo.y + P.H) / T, 'fen', R.cx('fen') / T, (me.fen.y + P.H) / T);
  assert.ok(me.lumo.y + P.H <= 6 * T + 1, 'Lumo is up on the high ledge');
  go('lumo', 51); go('fen', 44);
  power('lumo'); wait(800);
  assert.ok(R.cx('fen') > 50 * T, 'Lumo pulls Fen across the gap');
  goAll({ fen: 56, lumo: 58 }); wait(200);
  assert.ok(g.positions().o.C, 'both switches open gate C');
  goAll({ lumo: 63, fen: 64 });
  go('fen', 65); power('fen');
  const bounce = (r, tx, topRow) => { go(r, tx); R.input[r] = { j: true, jp: true }; R.settle(3); R.input[r] = {}; until(() => me[r].ground && me[r].y < topRow * T, 300, r + ' bounces up'); R.settle(); };
  for (const r of ['lumo', 'fen']) bounce(r, 66, 5);
  go('lumo', 72); go('fen', 73);
  until(() => g.phase === 'clear', 30, 'level 2 clear');
  console.log('coop level 2 ok', (g.times[1].ms / 1000).toFixed(1) + 's');
  wait(5200); assert.strictEqual(g.level, 2);
  if (process.env.DBG) { console.log('L3 start crate', g.crates[0], 'broken', Object.keys(g.broken), 'open', g.open); wait(500); console.log('L3 +0.5s crate', g.crates[0]); }

  // ---- level 3: The Rising Ink
  const up = (r, tx, dir = 1) => { go(r, tx); jump(r, dir, 50); };
  const on = (r, row) => Math.abs(me[r].y + P.H - row * T) < 1 && me[r].ground;
  for (const r of ['lumo', 'fen']) {
    up(r, 6); assert.ok(on(r, 40), r + ' on the first ledge');
    up(r, 12); assert.ok(on(r, 38), r + ' on the second');
    up(r, 14, -1); assert.ok(on(r, 36), r + ' on the third');
    go(r, 10); jump(r, 0, 60); assert.ok(on(r, 34), r + ' on the fourth');
    up(r, 7, -1);
  }
  assert.ok(me.lumo.y + P.H <= 32 * T + 1 && me.fen.y + P.H <= 32 * T + 1, 'both up on the first ledge');
  go('fen', 3); power('fen');
  go('lumo', 2); climb('lumo', 23 * T, 1);
  go('fen', 2); climb('fen', 23 * T, 1);
  go('lumo', 7); if (process.env.DBG) console.log('before lift', g.crates[0], R.cx('lumo') / T, (me.lumo.y + P.H) / T);
  power('lumo'); if (process.env.DBG) console.log('lifted', g.crates[0].by); go('lumo', 9); if (process.env.DBG) console.log('carry', g.crates[0], R.cx('lumo') / T); power('lumo'); if (process.env.DBG) console.log('dropped', g.crates[0]); R.settle(30);
  if (process.env.DBG) console.log('crate', g.crates[0], 'deaths', g.deaths, 'cp', g.cp, 'ink', g.inkY / T, 'lumo', R.cx('lumo') / T, (me.lumo.y + P.H) / T, 'lt', (g.clock() - g.levelStart) / 1000);
  assert.strictEqual(Math.floor(g.crates[0].x / T), 10, 'crate by the edge');
  go('fen', 9); jump('fen', 1, 30); assert.ok(Math.abs(me.fen.y + P.H - g.crates[0].y) < 2, 'Fen on the crate');
  R.go('lumo', 9); onHead('lumo', 'fen');
  jump('lumo', 1, 60);
  assert.ok(me.lumo.y + P.H <= 20 * T + 1, 'Lumo up on the high ledge');
  go('lumo', 12); power('lumo'); wait(900);
  assert.ok(me.fen.y + P.H <= 20 * T + 1, 'Fen pulled up');
  go('fen', 19); power('fen');
  for (const r of ['lumo', 'fen']) { go(r, 20); R.input[r] = { j: true, jp: true }; R.settle(3); R.input[r] = {}; until(() => me[r].ground && me[r].y < 13 * T, 300, r + ' bounces to the top'); R.settle(); }
  go('lumo', 17); go('fen', 18);
  until(() => g.phase === 'clear', 30, 'level 3 clear');
  wait(5200);
  assert.strictEqual(g.phase, 'final');
  assert.ok(g.result.full && g.result.played === 1 && g.result.total > 0, 'a full run is recorded');
  assert.strictEqual(g.result.winners.length, 2);
  console.log('coop level 3 ok; total', (g.result.total / 1000).toFixed(1) + 's, deaths', g.times.map(t => t.deaths));
}

// ---- server rules
{
  const g = new CoopGame('c2', 'h');
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host');
  assert.match(g.start(), /two players/);
  g.join('f', 'F'); g.join('w', 'Watcher');
  assert.strictEqual(g.roleOf('w'), null, 'a third person watches');
  assert.match(g.setRole('w', 'lumo'), /is Lumo/);
  assert.strictEqual(g.setRole('h', 'fen'), null, 'swap characters');
  assert.strictEqual(g.roles.fen, 'h'); assert.strictEqual(g.roles.lumo, 'f');
  g.setSettings({ start: 2 });
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.level, 2);
  // the ink rises, and a death sends both back with the ink lowered
  const y0 = g.positions().ink;
  for (let i = 0; i < 100; i++) { now += 100; g.tick(); }
  assert.ok(g.positions().ink < y0, 'ink rises');
  g.events = [];
  g.die('h');
  assert.strictEqual(g.events.filter(e => e.k === 'spawn').length, 2, 'both go back to the flag');
  // a run that skipped levels doesn't count
  g.times = [{ ms: 1000 }]; g.finish();
  assert.strictEqual(g.result.played, 0, 'practice runs from a later level are not ranked');
  assert.strictEqual(g.kick(g.pub('h')), "You can't remove yourself");
  // a full run goes on the Hall of Fame as a pair, with the time
  const { Rankings } = require('../lib/rankings');
  const rk = new Rankings(null);
  g.startLevel = 0; g.times = [{ ms: 30000 }, { ms: 40000 }, { ms: 50000 }]; g.runNo++; g.finish();
  assert.strictEqual(g.result.played, 1);
  rk.applyParty('coop', g.result);
  const lb = rk.coopLeaderboard();
  assert.strictEqual(lb.length, 1, 'one row per duo');
  assert.strictEqual(lb[0].time, 120000);
  assert.strictEqual(lb[0].names.length, 2);
  console.log('coop rules ok');
}
