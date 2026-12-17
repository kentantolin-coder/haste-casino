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
function makeRun(startLevel = 0) {
  const g = new CoopGame('c1', 'h');
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host'); g.join('f', 'Friend');
  assert.deepStrictEqual(g.seats[0], { lumo: 'h', fen: 'f' });
  g.setSettings({ start: startLevel });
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
  const run = g.run;
  handle();
  const sim = () => {
    frame++;
    if (!run.lv) { now += 1000 / 60; if (frame % 3 === 0) { g.tick(); handle(); } return; }
    const st = run.positions();
    const W = CS.world(run.lv, { open: st.o, broken: st.b, grown: run.grown });
    for (const r of ['lumo', 'fen']) {
      const o = r === 'lumo' ? 'fen' : 'lumo', inp = input[r];
      const boxes = run.crates.filter(c => !c.by).map(c => ({ x: c.x, y: c.y, w: T, h: T }));
      CS.step(me[r], { ...inp, jp: inp.jp }, W, 1 / 60, boxes, [{ x: me[o].x - 2, y: me[o].y, w: P.W + 4 }]);
      inp.jp = false;
      g.move(ids[r], { ...me[r], f: me[r].face, c: me[r].climb, n: n[r] });
      const hz = CS.hazard(me[r], W, st.ink, { gloom: st.gl, hot: CS.bossPlan(run.lv, st.bs, now).hot });
      if (hz && process.env.DBG) console.log('hazard', r, hz, run.level, (me[r].x / T).toFixed(1), ((me[r].y + P.H) / T).toFixed(2), st.bs && st.bs.st);
      if (hz) { g.die(ids[r]); handle(); }
    }
    now += 1000 / 60;
    if (frame % 3 === 0) { g.tick(); handle(); }
  };
  const cx = r => me[r].x + P.W / 2;
  const until = (cond, max, label) => { for (let i = 0; i < max; i++) { if (cond()) return; sim(); } assert.fail('timed out: ' + label + ' at ' + JSON.stringify({ lumo: [cx('lumo') / T, me.lumo.y / T], fen: [cx('fen') / T, me.fen.y / T], phase: run.phase, level: run.level })); };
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
  return { g, run, me, go, goAll, jump, hop, power, climb, onHead, wait, until, settle, cx, input, stop, now: () => now };
}

// each level's walkthrough: R is the harness, g.run the duo's state
const WALK = [];
WALK[0] = R => { // First Light
  const { run: g, me, go, jump, power, climb, onHead, until } = R;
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
};
WALK[1] = R => { // Bramble Bridges
  const { run: g, me, go, goAll, jump, power, onHead, wait, until } = R;
  go('fen', 7); power('fen');
  go('lumo', 18); go('fen', 21);
  go('lumo', 38); wait(3600); go('fen', 39);
  assert.strictEqual(g.cp, g.lv.flags.findIndex(f => f.tx === 38), 'second flag reached');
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
};
WALK[2] = R => { // The Rising Ink
  const { run: g, me, go, jump, power, climb, onHead, wait, until } = R;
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
};

WALK[3] = R => { // Mossy Locks
  const { run: g, go, goAll, power, climb, wait, until } = R;
  goAll({ lumo: 9, fen: 11 }); wait(200);
  assert.ok(g.positions().o.C, 'both switches open gate C');
  goAll({ lumo: 17, fen: 15 });
  power('lumo'); assert.strictEqual(g.crates[0].by, 'lumo', 'Lumo lifts the crate');
  go('lumo', 24); power('lumo'); R.settle(20);
  assert.strictEqual(Math.floor(g.crates[0].x / T), 25, 'crate on the switch');
  assert.ok(g.positions().o.A, 'the crate holds gate A open');
  goAll({ lumo: 31, fen: 33 });
  go('fen', 34); power('fen');
  goAll({ lumo: 48, fen: 47 });
  go('fen', 54); power('fen');
  for (const r of ['lumo', 'fen']) { go(r, 55); climb(r, 4 * T, 1); }
  goAll({ lumo: 70, fen: 71 });
  until(() => g.phase === 'clear', 30, 'level 4 clear');
};

const bounceUp = (R, r, tx, row) => { R.go(r, tx); R.input[r] = { j: true, jp: true }; R.settle(3); R.input[r] = {}; R.until(() => R.me[r].ground && R.me[r].y + P.H <= row * T + 1, 300, r + ' bounces up'); R.settle(); };
WALK[4] = R => { // Crumble Cascade
  const { run: g, me, go, goAll, jump, power, onHead, wait, until } = R;
  go('lumo', 22); wait(3600); go('fen', 23);
  go('fen', 27); power('fen');
  for (const r of ['lumo', 'fen']) bounceUp(R, r, 28, 6);
  go('lumo', 46); wait(3600); go('fen', 47);
  assert.strictEqual(g.lv.flags[g.cp].tx, 46, 'second flag');
  go('fen', 53); onHead('lumo', 'fen');
  jump('lumo', 1, 60);
  assert.ok(me.lumo.y + P.H <= 3 * T + 1, 'Lumo is up on the shelf');
  go('lumo', 69); go('lumo', 66); go('fen', 57);
  power('lumo'); wait(800);
  assert.ok(R.cx('fen') > 64 * T, 'Lumo pulls Fen across the gap');
  goAll({ lumo: 80, fen: 81 });
  until(() => g.phase === 'clear', 30, 'level 5 clear');
};

WALK[5] = R => { // The Ink Well
  const { run: g, me, go, jump, power, climb, onHead, wait, until } = R;
  const up = (r, tx, dir = 1) => { go(r, tx); jump(r, dir, 50); };
  const on = (r, row) => Math.abs(me[r].y + P.H - row * T) < 1 && me[r].ground;
  for (const r of ['lumo', 'fen']) {
    up(r, 6); assert.ok(on(r, 48), r + ' on the first board');
    up(r, 12); assert.ok(on(r, 46), r + ' on the second');
    up(r, 14, -1); assert.ok(on(r, 44), r + ' on the third');
    go(r, 10); jump(r, 0, 60); assert.ok(on(r, 42), r + ' on the fourth');
    up(r, 7, -1); assert.ok(on(r, 40), r + ' on the rock');
  }
  go('fen', 4); power('fen');
  for (const r of ['lumo', 'fen']) bounceUp(R, r, 3, 33);
  go('lumo', 12); power('lumo'); assert.strictEqual(g.crates[0].by, 'lumo');
  go('lumo', 14); power('lumo'); R.settle(30);
  assert.strictEqual(Math.floor(g.crates[0].x / T), 15, 'crate at the edge');
  go('fen', 14); jump('fen', 1, 30); assert.ok(Math.abs(me.fen.y + P.H - g.crates[0].y) < 2, 'Fen on the crate');
  go('lumo', 14); onHead('lumo', 'fen');
  jump('lumo', 1, 60); assert.ok(on('lumo', 29), 'Lumo up on the high ledge');
  go('lumo', 17); power('lumo'); wait(900);
  assert.ok(me.fen.y + P.H <= 29 * T + 1, 'Fen pulled up');
  go('fen', 22); power('fen');
  for (const r of ['lumo', 'fen']) { go(r, 23); climb(r, 21 * T, -1); assert.ok(on(r, 22), r + ' off the vine'); go(r, r === 'lumo' ? 16 : 18); }
  for (const r of ['lumo', 'fen']) {
    go(r, 14); jump(r, -1, 50); assert.ok(on(r, 20), r + ' on the crumbly ledge');
    jump(r, -1, 50); assert.ok(on(r, 18), r + ' over the crumbly ledge');
    wait(3600);
  }
  go('fen', 5); power('fen');
  for (const r of ['lumo', 'fen']) bounceUp(R, r, 6, 11);
  go('lumo', 10); go('fen', 11);
  until(() => g.phase === 'clear', 30, 'level 6 clear');
};

WALK[6] = R => { // Drop Zone
  const { run: g, me, go, goAll, jump, power, climb, onHead, wait, until } = R;
  go('fen', 5); onHead('lumo', 'fen'); jump('lumo', 1, 60);
  assert.ok(me.lumo.y + P.H <= 10 * T + 1, 'Lumo up on the ledge');
  go('lumo', 8); power('lumo'); assert.strictEqual(g.crates[0].by, 'lumo');
  go('lumo', 12); power('lumo'); R.settle(40);
  assert.deepStrictEqual([g.crates[0].x / T, g.crates[0].y / T], [13, 12], 'the crate drops onto the switch');
  assert.ok(g.positions().o.A, 'gate A held open');
  goAll({ lumo: 24, fen: 25 });
  go('fen', 26); power('fen');
  goAll({ lumo: 40, fen: 41 });
  goAll({ lumo: 45, fen: 46 }); wait(200);
  assert.ok(g.positions().o.D, 'both switches open gate D');
  goAll({ lumo: 59, fen: 60 });
  assert.strictEqual(g.deaths, 0, 'over the crumbly floor together');
  go('fen', 65); power('fen');
  for (const r of ['lumo', 'fen']) { go(r, 66); climb(r, 4 * T, 1); go(r, r === 'lumo' ? 72 : 70); }
  goAll({ lumo: 75, fen: 76 });
  until(() => g.phase === 'clear', 30, 'level 7 clear');
};

WALK[7] = R => { // Night Garden
  const { run: g, me, go, goAll, jump, power, onHead, wait, until } = R;
  go('fen', 9); power('fen');
  for (const r of ['lumo', 'fen']) bounceUp(R, r, 10, 8);
  go('fen', 28); onHead('lumo', 'fen'); jump('lumo', 1, 60);
  go('lumo', 40); go('lumo', 36);
  assert.ok(Math.abs(me.lumo.y + P.H - 8 * T) < 1, 'Lumo over the gap');
  power('lumo'); wait(800);
  assert.ok(R.cx('fen') > 34 * T && Math.abs(me.fen.y + P.H - 8 * T) < 1, 'Fen pulled across');
  go('lumo', 38); power('lumo'); assert.strictEqual(g.crates[0].by, 'lumo');
  go('lumo', 47); power('lumo'); R.settle(30);
  assert.strictEqual(Math.floor(g.crates[0].x / T), 48, 'crate at the wall');
  go('fen', 47); jump('fen', 1, 30); assert.ok(Math.abs(me.fen.y + P.H - g.crates[0].y) < 2, 'Fen on the crate');
  go('lumo', 47); onHead('lumo', 'fen'); jump('lumo', 1, 60);
  assert.ok(me.lumo.y + P.H <= 4 * T + 1, 'Lumo on top of the wall');
  go('lumo', 50); power('lumo'); wait(900);
  assert.ok(me.fen.y + P.H <= 4 * T + 1, 'Fen pulled up');
  for (const r of ['lumo', 'fen']) {
    go(r, 57); jump(r, 1, 60); go(r, 61); jump(r, 1, 60); go(r, 66); jump(r, 1, 60); go(r, 71); jump(r, 1, 60);
    assert.ok(R.cx(r) > 74 * T && Math.abs(me[r].y + P.H - 10 * T) < 1, r + ' over the boards');
    go(r, r === 'lumo' ? 80 : 77);
  }
  assert.strictEqual(g.deaths, 0);
  goAll({ lumo: 84, fen: 85 });
  until(() => g.phase === 'clear', 30, 'level 8 clear');
};

WALK[8] = R => { // Thornstorm
  const { run: g, me, go, goAll, jump, power, onHead, wait, until } = R;
  for (const r of ['lumo', 'fen']) {
    go(r, 9); jump(r, 1, 60); go(r, 14); jump(r, 1, 60); jump(r, 1, 60); go(r, 23); jump(r, 1, 60);
    assert.ok(R.cx(r) > 26 * T && Math.abs(me[r].y + P.H - 13 * T) < 1, r + ' over the boards');
    go(r, r === 'lumo' ? 31 : 28); wait(3600);
  }
  assert.strictEqual(g.deaths, 0);
  power('lumo'); assert.strictEqual(g.crates[0].by, 'lumo');
  go('fen', 39); power('fen');
  go('lumo', 49); me.lumo.face = 1; R.settle(1); power('lumo'); R.settle(30);
  assert.strictEqual(Math.floor(g.crates[0].x / T), 50, 'crate on the switch');
  assert.ok(g.positions().o.A, 'gate A held open');
  goAll({ lumo: 61, fen: 62 });
  go('fen', 69); onHead('lumo', 'fen'); jump('lumo', 1, 60);
  assert.ok(me.lumo.y + P.H <= 9 * T + 1, 'Lumo on the wall');
  go('lumo', 73); power('lumo'); wait(900);
  assert.ok(me.fen.y + P.H <= 9 * T + 1, 'Fen pulled up');
  go('fen', 77); power('fen');
  for (const r of ['lumo', 'fen']) { bounceUp(R, r, 78, 3); go(r, r === 'lumo' ? 83 : 80); }
  goAll({ lumo: 86, fen: 87 });
  until(() => g.phase === 'clear', 30, 'level 9 clear');
};

WALK[9] = R => { // The Last Light
  const { run: g, me, go, goAll, jump, power, climb, onHead, wait, until } = R;
  const on = (r, row) => Math.abs(me[r].y + P.H - row * T) < 1 && me[r].ground;
  goAll({ lumo: 10, fen: 12 }); wait(200);
  assert.ok(g.positions().o.C, 'both switches open gate C');
  goAll({ lumo: 17, fen: 19 });
  power('fen');
  for (const r of ['lumo', 'fen']) { go(r, 20); climb(r, 50 * T, 1); assert.ok(on(r, 51), r + ' off the vine'); go(r, r === 'lumo' ? 24 : 21); }
  onHead('lumo', 'fen'); jump('lumo', -1, 60);
  assert.ok(on('lumo', 48), 'Lumo on the shelf');
  go('lumo', 17); power('lumo'); wait(900);
  assert.ok(on('fen', 48), 'Fen pulled up');
  go('lumo', 15); power('lumo'); assert.strictEqual(g.crates[1].by, 'lumo');
  go('lumo', 14); me.lumo.face = -1; R.settle(1); power('lumo'); R.settle(30);
  assert.strictEqual(Math.floor(g.crates[1].x / T), 13, 'crate at the edge');
  go('fen', 14); jump('fen', -1, 30); assert.ok(Math.abs(me.fen.y + P.H - g.crates[1].y) < 2, 'Fen on the crate');
  go('lumo', 14); onHead('lumo', 'fen'); jump('lumo', -1, 60);
  assert.ok(on('lumo', 44), 'Lumo up on the ledge');
  go('lumo', 10); power('lumo'); wait(900);
  assert.ok(on('fen', 44), 'Fen pulled up');
  go('fen', 5); power('fen');
  for (const r of ['lumo', 'fen']) { bounceUp(R, r, 4, 37); go(r, 8); }
  for (const r of ['lumo', 'fen']) {
    go(r, 10); jump(r, 1, 50); assert.ok(on(r, 35), r + ' on the board');
    go(r, 16); jump(r, 1, 50); assert.ok(on(r, 33), r + ' on the rock');
    go(r, r === 'lumo' ? 26 : 25); wait(3600);
  }
  power('fen');
  for (const r of ['lumo', 'fen']) { go(r, 25); climb(r, 25 * T, -1); assert.ok(on(r, 26), r + ' off the vine'); go(r, r === 'lumo' ? 21 : 19); }
  go('lumo', 23); power('lumo'); assert.strictEqual(g.crates[0].by, 'lumo');
  go('lumo', 15); me.lumo.face = -1; R.settle(1); power('lumo'); R.settle(30);
  assert.strictEqual(Math.floor(g.crates[0].x / T), 14, 'crate on the switch');
  assert.ok(g.positions().o.D, 'the trapdoor is open');
  go('fen', 16); power('fen');
  for (const r of ['lumo', 'fen']) { bounceUp(R, r, 17, 19); go(r, r === 'lumo' ? 10 : 12); }
  goAll({ lumo: 4, fen: 5 });
  until(() => g.phase === 'clear', 30, 'level 10 clear');
};


// ---- the bosses: both players steer every frame, stepping out of the red shadows and onto the switches
const crateInfo = g => g.crates.map(c => [(c.x / T).toFixed(1), (c.y / T).toFixed(1), c.by]).join(';');
function bossFight(R, opts) {
  const { run: g, me, input, until, cx, power } = R;
  const B = g.lv.boss;
  const order = ['floor', 'low', 'high'];
  const Y = opts.levels; // feet rows for floor / low / high
  const levelOf = r => {
    const feet = me[r].y + P.H;
    if (opts.ledge && cx(r) < opts.ledge * T + 14 && Math.abs(feet - Y.high * T) < 3) return 'ledge';
    for (const k of order) if (Y[k] != null && Math.abs(feet - Y[k] * T) < 3) return k;
    return null;
  };
  const boardOf = (r, lvl) => (lvl === 'floor' ? [B.x0, B.x1 - 1] : opts.boards[lvl].find(([a, b]) => cx(r) >= a * T - P.W / 2 && cx(r) <= (b + 1) * T + P.W / 2));
  const stuck = { lumo: { n: 0, x: 0 }, fen: { n: 0, x: 0 } };
  const steer = (r, tx) => {
    const d = (tx + 0.5) * T - cx(r), brake = (me[r].vx * me[r].vx) / (2 * P.ACC) + 1;
    input[r] = { l: d < -brake, r: d > brake };
    // walking into something (a crate): hop over it
    const k = stuck[r];
    if (Math.abs(d) >= 3 && me[r].ground && Math.abs(cx(r) - k.x) < 0.5) { if (++k.n > 4) { input[r].j = input[r].jp = true; k.n = 0; } } else k.n = 0;
    k.x = cx(r);
    return Math.abs(d) < 3 && Math.abs(me[r].vx) < 1;
  };
  const playerAt = (tx, feet) => ({ x: (tx + 0.5) * T - P.W / 2, y: feet - P.H, w: P.W, h: P.H }); // tx may be fractional
  const threat = (tx, feet, rects) => { const p = playerAt(tx, feet); return rects.some(q => q.x < p.x + p.w + 6 && q.x + q.w > p.x - 6 && q.y < p.y + p.h && q.y + q.h > p.y); };
  // go to tile tx on a level, hopping up through the boards or walking off their edges
  const nav = (r, tx, lvl, rects) => {
    if (!me[r].ground) return false;
    const cur = levelOf(r);
    if (cur === 'ledge') { if (rects.tide) steer(r, 2); else steer(r, opts.ledge + 1); return false; }
    if (!cur) return false;
    const ci = order.indexOf(cur), ti = order.indexOf(lvl), sup = boardOf(r, cur);
    if (!sup) { steer(r, Math.round(cx(r) / T) + 1); return false; }
    if (ci === ti) {
      // the nearest safe tile on this board to where we're headed
      const feet = me[r].y + P.H, lo = sup ? sup[0] : B.x0, hi = sup ? sup[1] : B.x1 - 1;
      let best = Math.max(lo, Math.min(hi, tx));
      if (threat(best, feet, rects) || threat(cx(r) / T - 0.5, feet, rects)) {
        const here = Math.round(cx(r) / T - 0.5);
        let found = null;
        for (let d = 0; d <= hi - lo && found == null; d++) for (const c of [here - d, here + d]) if (c >= lo && c <= hi && !threat(c, feet, rects)) { found = c; break; }
        if (found != null) best = found;
      }
      // don't walk into thorns that are coming or out: wait for them to go
      const x0 = Math.min(cx(r), (best + 0.5) * T) - 14, x1 = Math.max(cx(r), (best + 0.5) * T) + 14;
      if (!threat(cx(r) / T - 0.5, feet, rects) && rects.some(q => q.x < x1 && q.x + q.w > x0 && q.y < feet && q.y + q.h > feet - P.H)) { R.stop(r); return false; }
      return steer(r, best);
    }
    if (ti > ci) {
      const next = order[ci + 1], boards = opts.boards[next];
      const tb = boards.slice().sort((a, b) => Math.abs((a[0] + a[1]) / 2 - tx) - Math.abs((b[0] + b[1]) / 2 - tx))
        .find(b => !sup || (b[0] <= sup[1] && b[1] >= sup[0]));
      const lo = Math.max(tb[0], sup ? sup[0] : 0), hi = Math.min(tb[1], sup ? sup[1] : 99);
      if (steer(r, Math.max(lo, Math.min(hi, tx)))) input[r] = { j: true, jp: true };
      return false;
    }
    steer(r, tx < sup[0] ? sup[0] - 1 : tx > sup[1] ? sup[1] + 1 : (tx - sup[0] < sup[1] - tx ? sup[0] - 1 : sup[1] + 1));
    return false;
  };
  let hits = 0;
  until(() => {
    const bs = g.boss, plan = CS.bossPlan(g.lv, bs, R.now()), rects = [...plan.warn, ...plan.hot];
    rects.tide = plan.tide != null || plan.tideWarn != null;
    rects.hot = plan.hot;
    if (bs.st === 'down') return true;
    for (const r of ['lumo', 'fen']) {
      const t = opts.target(r, bs, plan, rects);
      if (t.act) { t.act(); continue; }
      nav(r, t.tx, t.lvl, rects);
    }
    if (bs.hp < (opts.lastHp ?? bs.max)) { hits++; opts.lastHp = bs.hp; }
    if (process.env.DBG && (opts.f = (opts.f || 0) + 1) % 30 === 0) console.log('t', ((R.now() - g.levelStart) / 1000).toFixed(1), bs.st, bs.hp, 'lumo', (cx('lumo') / T).toFixed(1), ((me.lumo.y + P.H) / T).toFixed(2), me.lumo.ground, JSON.stringify(input.lumo), 'crate', crateInfo(g), 'fen', (cx('fen') / T).toFixed(1), ((me.fen.y + P.H) / T).toFixed(2));
    return false;
  }, 60 * 120, 'beat ' + B.name);
  for (const r of ['lumo', 'fen']) R.stop(r);
  assert.strictEqual(g.boss.hp, 0, B.name + ' is beaten');
  assert.ok(g.positions().o.D, 'its den opens');
  return hits;
}

WALK.b1 = R => { // BOSS: The Bramble King
  const { run: g, goAll, until } = R;
  const plates = { lumo: 10, fen: 32 }, home = { lumo: 12, fen: 30 };
  bossFight(R, {
    levels: { floor: 13 }, boards: {},
    target: (r, bs) => ({ tx: bs.st === 'tired' ? plates[r] : home[r], lvl: 'floor' }),
  });
  goAll({ lumo: 39, fen: 40 });
  until(() => g.phase === 'clear', 30, 'bramble clear');
};

// Lumo takes the crate to its switch: from whichever side Lumo is on, then put it down facing the switch
function crateStep(R, plate, row, lvl = 'floor') {
  const { run: g, me, cx, power } = R, c = g.crates[0];
  if (!c.by && Math.round(c.x / T) === plate && Math.abs(c.y - row * T) < 2) return null;
  if (c.by === 'lumo') {
    const from = cx('lumo') > (plate + 0.5) * T ? plate + 1 : plate - 1, face = from > plate ? -1 : 1;
    if (Math.abs(cx('lumo') - (from + 0.5) * T) < 6 && me.lumo.ground) {
      if (me.lumo.face === face) return { act: () => { R.stop('lumo'); power('lumo'); } };
      return { act: () => { R.input.lumo = { r: face > 0, l: face < 0 }; } };
    }
    return { tx: from, lvl };
  }
  const ctx = Math.round(c.x / T), side = cx('lumo') > c.x + T / 2 ? ctx + 1 : ctx - 1;
  if (Math.abs(cx('lumo') - (side + 0.5) * T) < 10 && me.lumo.ground) return { act: () => { R.stop('lumo'); power('lumo'); } };
  return { tx: side, lvl };
}

WALK.b2 = R => { // BOSS: The Ink Leviathan
  const { run: g, until, goAll } = R;
  bossFight(R, {
    levels: { floor: 17, low: 15, high: 13 }, ledge: 5,
    boards: { low: [[9, 12], [18, 22], [27, 31]], high: [[10, 14], [20, 24], [30, 34]] },
    target: (r, bs) => {
      const calm = bs.st === 'tired' || bs.st === 'intro';
      if (r === 'lumo' && calm) { const c = crateStep(R, 12, 16); if (c) return c; }
      if (bs.st === 'tired') return { tx: r === 'lumo' ? 23 : 34, lvl: 'floor' };
      return { tx: r === 'lumo' ? 22 : 32, lvl: 'high' };
    },
  });
  goAll({ lumo: 41, fen: 42 });
  until(() => g.phase === 'clear', 30, 'leviathan clear');
};

WALK.b3 = R => { // BOSS: The Pebble Golem
  const { run: g, goAll, until } = R;
  const plates = { lumo: 9, fen: 26 }, home = { lumo: 11, fen: 24 };
  bossFight(R, { levels: { floor: 13 }, boards: {}, target: (r, bs) => ({ tx: bs.st === 'tired' ? plates[r] : home[r], lvl: 'floor' }) });
  goAll({ lumo: 31, fen: 32 });
  until(() => g.phase === 'clear', 30, 'golem clear');
};

WALK.b4 = R => { // BOSS: The Crumble Crab
  const { run: g, goAll, until } = R;
  bossFight(R, {
    levels: { floor: 13 }, boards: {},
    target: (r, bs) => {
      if (r === 'lumo' && (bs.st === 'tired' || bs.st === 'intro')) { const c = crateStep(R, 10, 12); if (c) return c; }
      if (bs.st === 'tired') return { tx: r === 'lumo' ? 21 : 32, lvl: 'floor' };
      return { tx: r === 'lumo' ? 20 : 30, lvl: 'floor' };
    },
  });
  goAll({ lumo: 39, fen: 40 });
  until(() => g.phase === 'clear', 30, 'crab clear');
};

WALK.b5 = R => { // BOSS: The Gloom Wraith
  const { run: g, goAll, until } = R;
  bossFight(R, {
    levels: { floor: 13, low: 11 }, boards: { low: [[15, 18], [20, 24], [27, 30]] },
    target: (r, bs) => (r === 'lumo' ? { tx: bs.st === 'tired' ? 10 : 12, lvl: 'floor' } : { tx: 22, lvl: 'low' }),
  });
  goAll({ lumo: 39, fen: 40 });
  until(() => g.phase === 'clear', 30, 'wraith clear');
};

// the whole adventure, or one level with COOP_LEVEL=n (1-based) while building levels
{
  const only = process.env.COOP_LEVEL ? Number(process.env.COOP_LEVEL) - 1 : null;
  const R = makeRun(only ?? 0), g = R.g, run = R.run;
  const last = only ?? CS.LEVELS.length - 1;
  for (let i = only ?? 0; i <= last; i++) {
    assert.strictEqual(run.level, i, 'on level ' + (i + 1));
    const key = CS.LEVELS[i].key;
    assert.ok(WALK[key], 'a walkthrough for level ' + (i + 1));
    WALK[key](R);
    const t = run.times[run.times.length - 1];
    console.log(`coop level ${i + 1} ok ${(t.ms / 1000).toFixed(1)}s (par ${CS.LEVELS[i].par}s) ${'★'.repeat(t.stars)}`);
    if (only != null) process.exit(0);
    R.wait(5200);
  }
  assert.strictEqual(run.phase, 'done');
  assert.strictEqual(g.phase, 'final', 'one duo finishing ends the race');
  const r = g.result;
  assert.ok(r.duos[0].full && r.played === 1, 'a full run is recorded');
  assert.strictEqual(r.winners.length, 2);
  assert.strictEqual(r.standings[0].levels.length, CS.LEVELS.length);
  console.log('coop full run ok; total', (r.standings[0].time / 1000).toFixed(1) + 's, deaths', run.times.map(t => t.deaths).join(','), 'stars', r.standings[0].stars);
}

// ---- server rules
{
  const g = new CoopGame('c2', 'h');
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host');
  assert.match(g.start(), /at least one duo/);
  g.join('f', 'F'); g.join('w', 'Watcher');
  assert.deepStrictEqual(g.seatOf('w'), { duo: 1, role: 'lumo' }, 'a third person starts a second duo');
  g.setRole('w', 'watch');
  assert.strictEqual(g.seatOf('w'), null, 'and can watch instead');
  assert.match(g.setRole('w', 'lumo', 0), /is Lumo in duo 1/);
  assert.strictEqual(g.setRole('h', 'fen', 0), null, 'swap characters');
  assert.deepStrictEqual(g.seats[0], { lumo: 'f', fen: 'h' });
  assert.strictEqual(g.seats.length, 1, 'empty duos are tidied away');
  const inkLevel = CS.LEVELS.findIndex(l => l.ink);
  g.setSettings({ start: inkLevel, limit: 10 });
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.runs.length, 1, 'only full duos race');
  const run = g.run;
  assert.strictEqual(run.level, inkLevel);
  assert.strictEqual(g.watchOf('w'), 0, 'the watcher sees the duo');
  // the ink rises, and a death sends both back with the ink lowered
  const y0 = run.positions().ink;
  for (let i = 0; i < 100; i++) { now += 100; g.tick(); }
  assert.ok(run.positions().ink < y0, 'ink rises');
  g.events = [];
  g.die('h');
  assert.strictEqual(g.events.filter(e => e.k === 'spawn').length, 2, 'both go back to the flag');
  assert.ok(g.events.every(e => e.duo === 0), 'events carry their duo');
  assert.strictEqual(g.kick(g.pub('h')), "You can't remove yourself");
  // the time limit ends the race
  now = g.endsAt + 1; g.tick();
  assert.strictEqual(g.phase, 'final');
  assert.strictEqual(g.result.played, 0, 'nobody cleared a level: nothing to rank');
  console.log('coop rules ok');
}

// ---- the Gloom and the bosses
{
  const g = new CoopGame('c4', 'h');
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host'); g.join('f', 'F');
  const gl = CS.LEVELS.findIndex(l => l.chase);
  g.setSettings({ start: gl }); g.start();
  const run = g.run;
  const x0 = run.positions().gl;
  for (let i = 0; i < 150; i++) { now += 100; g.tick(); }
  assert.ok(run.positions().gl > x0 + 2 * T, 'the Gloom creeps in: ' + x0 + ' -> ' + run.positions().gl);
  g.events = []; g.die('f');
  assert.strictEqual(g.events.filter(e => e.k === 'spawn').length, 2, 'the Gloom sends both back');
  assert.ok(run.positions().gl <= 0, 'and drops back');
  assert.strictEqual(CS.hazard({ x: 10, y: 100 }, CS.world(run.lv), null, { gloom: 40 }), 'gloom');
  // later levels are less forgiving
  assert.ok(CS.parse(CS.LEVELS.length - 2).gate < CS.parse(0).gate && CS.parse(CS.LEVELS.length - 2).crumble < CS.parse(0).crumble);
  // a boss: attacks, tires, and is struck only when every switch is pressed while it's tired
  const bi = CS.LEVELS.findIndex(l => l.boss);
  g.toLobby(); g.toLobby(); g.setSettings({ start: bi }); g.start();
  const b = g.run, B = b.lv.boss;
  assert.strictEqual(b.positions().bs.st, 'intro');
  now += B.intro + 10; g.tick();
  assert.strictEqual(b.boss.st, 'attack');
  const seenHot = [];
  for (let t = 0; t < B.phases[0].len; t += 50) { const p = CS.bossPlan(b.lv, b.boss, now + t); seenHot.push(...p.hot); }
  assert.ok(seenHot.length > 0, 'it attacks');
  assert.ok(CS.bossPlan(b.lv, b.boss, now + 1234).warn.length >= 0);
  const plates = b.lv.plates.A.map(i => ({ x: (i % b.lv.w) * T + 6, y: Math.floor(i / b.lv.w) * T + T - P.H }));
  g.move('h', { ...plates[0], n: b.pos.lumo.n });
  now += B.phases[0].len + 10; g.tick();
  assert.strictEqual(b.boss.st, 'tired');
  now += 100; g.tick();
  assert.strictEqual(b.boss.hp, B.hp, 'one switch is not enough');
  g.move('f', { ...plates[1], n: b.pos.fen.n });
  now += 100; g.tick();
  assert.strictEqual(b.boss.hp, B.hp - 1, 'both switches strike');
  assert.strictEqual(b.boss.st, 'hurt');
  now += 1600; g.tick();
  assert.strictEqual(b.boss.st, 'attack'); assert.strictEqual(b.boss.ph, 1, 'it gets fiercer');
  assert.ok(!b.positions().o.D, 'the den stays shut');
  console.log('coop gloom and bosses ok');

  // power-ups: touch one to get it; it comes back later; the bubble pops instead of you; a death loses it
  g.toLobby(); g.toLobby(); g.setSettings({ start: 0 }); g.start();
  const pr = g.run, it = pr.lv.items[0], at = { x: it.tx * T + 6, y: it.ty * T + 2 };
  g.events = [];
  g.move('f', { ...at, n: pr.pos.fen.n }); now += 100; g.tick();
  const ev = g.events.find(e => e.k === 'powerup');
  assert.ok(ev && ev.role === 'fen' && ev.kind === it.kind, 'Fen picks it up');
  assert.deepStrictEqual(pr.positions().it, [it.id], 'it is gone for now');
  assert.strictEqual(pr.positions().pw.fen[0], it.kind);
  now += CS.ITEM_BACK_MS + 100; g.move('f', { x: 3 * T, y: 11 * T - P.H, n: pr.pos.fen.n }); g.tick();
  assert.ok(!pr.positions().it, 'and comes back');
  assert.ok(!(pr.positions().pw || {}).fen, 'timed power-ups run out');
  pr.buff.lumo = { kind: 'bubble', until: 0 };
  g.events = []; g.pop('h');
  assert.ok(g.events.some(e => e.k === 'pop') && !pr.buff.lumo, 'the bubble pops');
  g.pop('h'); assert.ok(!g.events.filter(e => e.k === 'pop')[1], 'only once');
  pr.buff.fen = { kind: 'swift', until: now + 5000 };
  g.die('f'); assert.ok(!pr.buff.fen, 'a fall loses your power-up');
  // the physics: a feather jumps higher, boots run faster
  const lv0 = CS.parse(0), W0 = CS.world(lv0);
  const jumpTop = mul => { const pl = CS.fresh(3 * T, 12 * T - P.H); pl.jumpMul = mul; let top = pl.y; for (let f = 0; f < 90; f++) { CS.step(pl, { j: true, jp: f === 0 }, W0, 1 / 60); top = Math.min(top, pl.y); } return 12 * T - P.H - top; };
  assert.ok(jumpTop(CS.MODS.feather.jump) > 3 * T + 6, 'a feather clears a 3-tile wall alone: ' + jumpTop(CS.MODS.feather.jump));
  const runFar = mul => { const pl = CS.fresh(3 * T, 12 * T - P.H); pl.runMul = mul; for (let f = 0; f < 30; f++) CS.step(pl, { r: true }, W0, 1 / 60); return pl.x - 3 * T; };
  assert.ok(runFar(CS.MODS.swift.run) > runFar(1) * 1.3, 'boots run faster');
  // every level has its power-ups, and every boss arena has one
  assert.ok(CS.LEVELS.every((l, i) => CS.parse(i).items.length > 0));
  assert.deepStrictEqual(CS.LEVELS.map((l, i) => !!l.boss), CS.LEVELS.map((l, i) => i % 3 === 2), 'a boss after every two levels');
  console.log('coop power-ups ok');
}

// ---- 30 players: 15 duos race, each in its own world, and the results rank them
{
  const g = new CoopGame('c3', 'p0');
  let now = 1e6; g.clock = () => now;
  for (let i = 0; i < 30; i++) assert.strictEqual(g.join('p' + i, 'P' + i), null);
  assert.match(g.join('p30', 'Late'), /full/);
  assert.strictEqual(g.seats.length, 15, '15 duos');
  assert.ok(g.seats.every(s => s.lumo && s.fen));
  assert.strictEqual(g.shuffle(), null);
  assert.strictEqual(g.seats.length, 15);
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.runs.length, 15);
  // each duo has its own world: one duo's switch doesn't open another's gate
  const a = g.runs[0], b = g.runs[1];
  const plate = a.lv.plates.A[0], px = (plate % a.lv.w) * T + 6, py = Math.floor(plate / a.lv.w) * T + T - P.H;
  g.move(a.roles.lumo, { x: px, y: py, n: a.pos.lumo.n });
  now += 100; g.tick();
  assert.ok(a.positions().o.A, "duo 1's gate opens");
  assert.ok(!b.positions().o.A, "duo 2's stays shut");
  // everyone sees the others as ghosts on the same level
  const snaps = g.snapshots();
  assert.strictEqual(snaps[0].gh.length, 28, 'ghosts of the other 14 duos');
  // the leading duo clears two levels, another one, the rest none; then the host ends the race
  const clear = run => {
    const lv = run.lv, e = lv.exits[0], x = (e % lv.w) * T + 6, y = Math.floor(e / lv.w) * T + T - P.H;
    for (const r of ['lumo', 'fen']) g.move(run.roles[r], { x, y, n: run.pos[r].n });
    now += 100; g.tick(); assert.strictEqual(run.phase, 'clear');
    now += 5100; g.tick();
  };
  clear(g.runs[3]); clear(g.runs[3]); clear(g.runs[7]);
  const view = g.viewFor(g.runs[3].roles.fen);
  assert.strictEqual(view.race[0].k, 3, 'the leader is on top of the race board');
  assert.strictEqual(view.race[1].k, 7);
  g.toLobby(); // the host ends the race
  assert.strictEqual(g.phase, 'final');
  const r = g.result;
  assert.strictEqual(r.duos.length, 15);
  assert.strictEqual(r.standings.length, 30);
  assert.deepStrictEqual(r.winners.sort(), [g.runs[3].roles.lumo, g.runs[3].roles.fen].sort());
  assert.strictEqual(r.standings.find(s => s.id === g.runs[3].roles.lumo).cleared, 2);
  // rankings: stars per level, level records and the player board
  const { Rankings } = require('../lib/rankings');
  const rk = new Rankings(null);
  rk.applyParty('coop', r);
  const pl = rk.coopPlayers();
  assert.strictEqual(pl.length, 4, 'only players who cleared a level are listed');
  assert.strictEqual(pl[0].clears, 2);
  assert.ok(pl[0].stars >= 2 && pl[0].stars <= 6);
  const recs = rk.coopLevelRecords(CS.LEVELS.map(l => l.key));
  assert.strictEqual(recs[0].length, 2, 'two duos have a level 1 time');
  assert.strictEqual(recs[0][0].names.length, 2);
  assert.strictEqual(recs[1].length, 1);
  assert.deepStrictEqual(rk.coopLeaderboard(), [], 'no full runs yet');
  // a full run (all levels from level 1) goes on the fastest-runs board
  const full = { id: 'x', played: 1, winners: ['a', 'b'], standings: ['a', 'b'].map((id, k) => ({ id, name: id, partner: k ? 'a' : 'b', place: 1, time: 600000, fullLevels: CS.LEVELS.length, cleared: CS.LEVELS.length, levels: CS.LEVELS.map((l, i) => ({ i, key: l.key, ms: 60000, deaths: 0, stars: 3 })) })) };
  rk.applyParty('coop', full);
  assert.strictEqual(rk.coopLeaderboard(50, CS.LEVELS.length).length, 1, 'one row per duo');
  assert.strictEqual(rk.coopLeaderboard(50, 10).length, 0, 'a run through a different set of levels is kept apart');
  assert.strictEqual(rk.coopPlayers()[0].stars, CS.LEVELS.length * 3);
  assert.strictEqual(rk.partyBadge('coop', 'a').title, 'Better Together');
  g.toLobby();
  assert.strictEqual(g.phase, 'lobby');
  console.log('coop 30 players ok');
}
