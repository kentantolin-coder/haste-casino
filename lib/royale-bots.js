// Party Royale bots: computer players that run on the server. Each tick a bot looks at the round the way a
// player would (it never peeks at hidden answers like the safe glass panels), picks where to go and whether to
// jump or dive, then moves with the same physics the browsers use.
const RS = require('../public/royale-shared.js');

const SKILL = { easy: 0.35, normal: 0.65, hard: 0.9 };
const NAMES = ['Turbo', 'Pixel', 'Nova', 'Sprocket', 'Ziggy', 'Comet', 'Widget', 'Blip', 'Rusty', 'Echo', 'Gizmo', 'Fizz', 'Nugget', 'Bolt',
  'Waffles', 'Pebble', 'Noodle', 'Biscuit', 'Jinx', 'Mochi', 'Tango', 'Socks', 'Dumpling', 'Zippy', 'Pretzel', 'Rocket', 'Taco', 'Sushi', 'Muffin', 'Clank'];

const TAU = Math.PI * 2;
const norm = a => Math.atan2(Math.sin(a), Math.cos(a));

function freshBrain() {
  return { vx: 0, vy: 0, kx: 0, ky: 0, vz: 0, stun: 0, diveReady: 0, lane: {}, pick: null, pickAt: 0, react: 0, lightAt: -1, jumpAt: 0, wander: Math.random() * TAU };
}

// Called once per tick during play for every bot still in the round.
function botStep(g, p, now) {
  const r = g.round, t = now - r.t0, lay = r.lay, sk = p.bot.skill, lazy = 1 - sk;
  const ai = p.ai || (p.ai = freshBrain());
  const dt = Math.min(0.2, Math.max(0.02, (now - (ai.last || now - 100)) / 1000));
  ai.last = now;
  const others = g.active().filter(o => o !== p);
  const dist = o => Math.hypot(o.x - p.x, o.y - p.y);
  const near = () => others.slice().sort((a, b) => dist(a) - dist(b));
  let tx = p.x, ty = p.y, jump = false, dive = false, go = true;

  if (r.mode === 'lights') {
    const L = RS.lightAt(lay.sched, t);
    if (L.start !== ai.lightAt) { ai.lightAt = L.start; ai.react = Math.random() * (120 + lazy * 650); ai.slack = Math.random() < lazy * 0.5; }
    tx = p.x + 120; ty = p.y + Math.sin(t / 900 + ai.wander) * 30;
    if (L.s === 'w' && !ai.slack) go = false;
    if (L.s === 'r' && t - L.start > ai.react) go = false;
    if (L.s === 'g' && L.next - t < 250 + sk * 300 && Math.random() < sk) go = false;
  } else if (r.mode === 'obstacle') {
    tx = p.x + 120; ty = 350 + Math.sin(t / 900 + ai.wander) * 180;
    jump = Math.random() < 0.05 + sk * 0.08;
  } else if (r.mode === 'bomb') {
    const list = near();
    if (p.bomb) { const o = list.find(o => !o.bomb); if (o) { tx = o.x; ty = o.y; dive = dist(o) < 80 + sk * 30; } }
    else {
      const h = list.find(o => o.bomb);
      if (h && dist(h) < 250 + sk * 250) { tx = p.x + (p.x - h.x) + (800 - p.x) * 0.3; ty = p.y + (p.y - h.y) + (550 - p.y) * 0.3; }
      else { tx = 800 + Math.cos(t / 3000 + ai.wander) * 450; ty = 550 + Math.sin(t / 3000 + ai.wander) * 300; }
    }
  } else if (r.mode === 'tiles') {
    // walk toward an intact tile on this floor, picking a new one now and then
    const L = r.fall[p.layer];
    if (!ai.pick || now > ai.pickAt || L[ai.pick] !== 0) {
      const cands = RS.hexes.map((h, i) => i).filter(i => L[i] === 0 && Math.hypot(RS.hexes[i].x - p.x, RS.hexes[i].y - p.y) < 260 && Math.hypot(RS.hexes[i].x - p.x, RS.hexes[i].y - p.y) > 60);
      ai.pick = cands.length ? cands[Math.floor(Math.random() * cands.length)] : null;
      ai.pickAt = now + 500 + lazy * 900;
    }
    if (ai.pick != null && Math.random() > lazy * 0.25) { tx = RS.hexes[ai.pick].x; ty = RS.hexes[ai.pick].y; }
    else { tx = 700 + Math.cos(t / 1500 + ai.wander) * 300; ty = 700 + Math.sin(t / 1500 + ai.wander) * 300; }
    const here = RS.hexAt(p.x, p.y);
    if (here >= 0 && L[here] && L[here] - now < 300 && Math.random() < sk) jump = true;
  } else if (r.mode === 'safe' && r.cyc) {
    if (ai.pickAt !== r.cyc.n) { ai.pickAt = r.cyc.n; ai.react = now + 300 + lazy * 2200; ai.slack = Math.random() < lazy * 0.35; }
    if (now > ai.react && !ai.slack) {
      let best = null;
      r.cyc.grid.forEach((s, i) => { if (s !== r.cyc.target) return; const x = (i % RS.GRID + 0.5) * RS.CELL, y = (Math.floor(i / RS.GRID) + 0.5) * RS.CELL, d = Math.hypot(x - p.x, y - p.y); if (!best || d < best.d) best = { x, y, d }; });
      if (best) { tx = best.x; ty = best.y; }
    }
  } else if (r.mode === 'glass') {
    const G = RS.GLASS, gl = r.glass;
    const row = Math.floor((p.x - G.x0) / G.step), next = p.x < G.x0 ? 0 : row + 1;
    if (next >= G.rows) { tx = G.finish + 150; ty = 350; if (p.z === 0 && p.x < G.finishX && p.x > G.x0 + row * G.step + G.pw - 24) jump = true; }
    else {
      const known = gl.proven.includes(next * 2) ? 0 : gl.proven.includes(next * 2 + 1) ? 1 : gl.broken.includes(next * 2) ? 1 : gl.broken.includes(next * 2 + 1) ? 0 : null;
      if (known != null) ai.lane[next] = known;
      else if (ai.lane[next] == null) ai.lane[next] = Math.random() < 0.5 ? 0 : 1;
      // the braver bots go first; the careful ones wait to see where others land
      const wait = p.x < G.startEnd && known == null && t < 2000 + lazy * 9000 + (ai.wander / TAU) * 8000;
      const edge = next === 0 ? G.startEnd : G.x0 + row * G.step + G.pw;
      tx = wait ? 150 : G.x0 + next * G.step + G.pw / 2; ty = G.lanes[ai.lane[next]];
      const cur = Math.abs(p.y - G.lanes[0]) < Math.abs(p.y - G.lanes[1]) ? 0 : 1;
      let ok = true;
      if (next > 0 && cur !== ai.lane[next] && p.z === 0) {
        ty = G.lanes[cur] + (ai.lane[next] > cur ? 1 : -1) * 75;
        if (Math.abs(p.y - ty) > 12) { tx = Math.min(tx, edge - 12); ok = false; } else { tx = G.x0 + next * G.step + 45; ty = G.lanes[ai.lane[next]] + (cur > ai.lane[next] ? 1 : -1) * 50; }
      }
      if (!wait && p.z === 0 && p.x > edge - 24 && ok) jump = true;
    }
  } else if (r.mode === 'jump') {
    const J = RS.JUMP, th = Math.atan2(p.y - J.cy, p.x - J.cx);
    tx = J.cx + Math.cos(th + 0.3) * 200; ty = J.cy + Math.sin(th + 0.3) * 200;
    const nowB = RS.jumpBars(t), fut = RS.jumpBars(t + 200);
    nowB.forEach(([a, live], i) => {
      if (!live || !fut[i]) return;
      const d0 = norm(th - a), d1 = norm(th - fut[i][0]);
      if (Math.sign(d0) !== Math.sign(d1) && Math.abs(d0) < 1.5 && now > ai.jumpAt) { ai.jumpAt = now + 500; if (Math.random() < 0.55 + sk * 0.45) jump = true; }
    });
  } else if (r.mode === 'hill') {
    const z = RS.hillAt(r.seed, t);
    tx = z.x + Math.cos(ai.wander) * 60 * lazy * 2; ty = z.y + Math.sin(ai.wander) * 60 * lazy * 2;
    const o = near().find(o => Math.hypot(o.x - z.x, o.y - z.y) < z.r && dist(o) < 70);
    if (o && Math.random() < 0.1 + sk * 0.2) { tx = o.x; ty = o.y; dive = true; }
  } else if (r.mode === 'coins') {
    let best = null;
    for (const c of r.coins) { const d = Math.hypot(c.x - p.x, c.y - p.y) * (1 + lazy * ((c.id * 7919) % 10) / 10); if (!best || d < best.d) best = { x: c.x, y: c.y, d }; }
    if (best) { tx = best.x; ty = best.y; }
    const o = near()[0];
    if (o && o.prog > 0 && dist(o) < 70 && Math.random() < sk * 0.3) { tx = o.x; ty = o.y; dive = true; }
  } else if (r.mode === 'meteor') {
    tx = 700 + Math.cos(t / 3000 + ai.wander) * 400; ty = 500 + Math.sin(t / 3000 + ai.wander) * 300;
    for (const [mt, x, y, rad] of lay.meteors) {
      if (mt - RS.METEOR.warn * (0.4 + sk * 0.6) > t) break;
      if (mt < t) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < rad + 30) { tx = p.x + (p.x - x) / (d || 1) * 200; ty = p.y + (p.y - y) / (d || 1) * 200; break; }
    }
  } else if (r.mode === 'run') {
    tx = p.x + 200; ty = 350 + Math.sin(ai.wander) * 150;
    const o = lay.track.find(o => o.x + o.w > p.x - 10 && o.x < p.x + 120 + sk * 60 && p.y + 25 > o.y && p.y - 25 < o.y + o.h);
    if (o && Math.random() > lazy * 0.3) {
      const close = o.x - p.x < 40 && o.x > p.x && p.z === 0;
      if (o.k === 'hurdle' || (o.k === 'pit' && o.h >= RS.RUN.h)) { if (close) jump = true; }
      else { const up = o.y, down = RS.RUN.h - (o.y + o.h); ty = up > down ? o.y - 40 : o.y + o.h + 40; if (o.k === 'pit' && close && Math.abs(p.y - ty) > 40) jump = true; }
    }
  } else if (r.mode === 'bowl') {
    tx = 700 + Math.cos(t / 4000 + ai.wander) * 300; ty = 500 + Math.sin(t / 4000 + ai.wander) * 200;
    for (const b of lay.balls) {
      if (b.t - 600 - sk * 1000 > t) break;
      const at = RS.bowlAt(b, t); if (!at && b.t <= t) continue;
      const lineY = b.side < 2, off = b.off, mine = lineY ? p.y : p.x;
      if (Math.abs(mine - off) < b.r + 45) {
        const away = mine > off ? 220 : -220;
        if (lineY) ty = p.y + away; else tx = p.x + away;
        if (b.r < 50 && at && Math.abs((lineY ? at.x - p.x : at.y - p.y)) < 70) jump = true;
        break;
      }
    }
  } else if (r.mode === 'avalanche') {
    tx = 600 + Math.sin(ai.wander + t / 5000) * 350; ty = 420;
    for (const o of lay.rocks) {
      if (o.t > t + 300 + sk * 700) break;
      const at = RS.avaAt(o, Math.max(t, o.t)); if (!at || at.y > p.y + 40) continue;
      if (o.log) { if (p.y - at.y < 60 && p.y - at.y > 0 && p.x > at.x - 20 && p.x < at.x + o.w + 20 && p.z === 0 && Math.random() < 0.6 + sk * 0.4) jump = true; }
      else if (Math.abs(at.x - p.x) < o.r + 60 && p.y - at.y < 500) tx = p.x + (p.x > at.x ? 220 : -220);
    }
  } else if (r.mode === 'hook') {
    const H = RS.HOOK, d0 = Math.hypot(p.x - H.cx, p.y - H.cy), pit = RS.hookPit(t);
    const o = near()[0];
    if (o) { tx = o.x; ty = o.y; if (dist(o) < 420 && Math.random() < 0.08 + sk * 0.25) dive = true; }
    if (d0 < pit + 120 || d0 > H.r - 90) { const k = ((pit + H.r) / 2) / (d0 || 1); tx = H.cx + (p.x - H.cx) * k; ty = H.cy + (p.y - H.cy) * k; dive = false; }
  } else if (r.mode === 'pixel' && r.pix) {
    // a bot "sees" the picture: the clearer it gets, the more likely it recognises it, and the surer it is
    const X = r.pix, P = RS.PIXEL;
    if (ai.pixI !== X.i + ':' + X.askAt) {
      ai.pixI = X.i + ':' + X.askAt;
      ai.seeAt = X.askAt + P.ask * Math.min(0.92, 0.2 + Math.random() * 0.55 * (1.25 - sk));
      ai.pad = null;
    }
    const open = now >= X.askAt && now < X.revealAt && !X.locks[p.id];
    if (open && now >= ai.seeAt && ai.pad == null) {
      const f = (now - X.askAt) / P.ask, sure = Math.min(0.97, 0.35 + f * 0.5 + sk * 0.25);
      const q = X.qs[X.i];
      ai.pad = Math.random() < sure ? q.ans : Math.floor(Math.random() * 4);
    }
    if (ai.pad != null && open) {
      const pad = P.pads[ai.pad];
      tx = pad.x + pad.w / 2 + Math.cos(ai.wander) * 60; ty = pad.y + pad.h / 2 + Math.sin(ai.wander) * 60;
      if (RS.padAt(p.x, p.y) === ai.pad) { dive = true; tx = p.x; ty = p.y; }
    } else if (!open && now >= X.revealAt) { tx = 700 + Math.cos(ai.wander) * 500; ty = 510 + Math.sin(ai.wander) * 40; }
    else { tx = p.x; ty = p.y; }
  } else if (r.mode === 'virus') {
    const list = near();
    if (p.inf) {
      const o = list.find(o => !o.inf && (!o.cure || Math.random() < lazy * 0.2)) || list.find(o => !o.inf);
      if (o) { tx = o.x; ty = o.y; dive = dist(o) < 70 && Math.random() < 0.15 + sk * 0.3; }
    } else {
      const h = list.find(o => o.inf);
      const cure = r.coins.slice().sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      if (p.cure && h && sk > 0.5) { tx = h.x; ty = h.y; }
      else if (h && dist(h) < 220 + sk * 250) { tx = p.x + (p.x - h.x) + (700 - p.x) * 0.35; ty = p.y + (p.y - h.y) + (500 - p.y) * 0.35; }
      else if (cure && !p.cure) { tx = cure.x; ty = cure.y; }
      else { tx = 700 + Math.cos(t / 3000 + ai.wander) * 450; ty = 500 + Math.sin(t / 3000 + ai.wander) * 320; }
    }
  } else if (r.mode === 'arena') {
    const o = near()[0];
    if (o) { tx = o.x; ty = o.y; dive = dist(o) < 75 && Math.random() < 0.3 + sk * 0.5; }
    if (Math.hypot(p.x - RS.ACX, p.y - RS.ACY) > RS.arenaRadius(t) - 90 - sk * 40) { tx = RS.ACX; ty = RS.ACY; dive = false; }
  }

  // ----- move, with the same feel as a player's bean -----
  const stunned = now < ai.stun;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  const ix = go && !stunned && d > 10 ? dx / d : 0, iy = go && !stunned && d > 10 ? dy / d : 0;
  const spd = RS.SPEED * (p.bomb || p.inf ? 1.12 : 1) * (0.88 + 0.12 * sk);
  const k = Math.min(1, dt * (p.z > 0 ? 5 : 12));
  ai.vx += (ix * spd - ai.vx) * k; ai.vy += (iy * spd - ai.vy) * k;
  const decay = Math.exp(-dt * 3.4); ai.kx *= decay; ai.ky *= decay;
  if (Math.hypot(ai.vx, ai.vy) > 25) p.f = Math.atan2(ai.vy, ai.vx);
  if (dive && !stunned && now >= ai.diveReady && r.mode !== 'lights') {
    if (d > 1) p.f = Math.atan2(dy, dx);
    ai.diveReady = now + (r.mode === 'hook' ? 1100 : r.mode === 'pixel' ? 300 : RS.DASH_CD) + lazy * 600;
    if (r.mode !== 'hook' && r.mode !== 'pixel') { ai.kx += Math.cos(p.f) * RS.DASH * 0.8; ai.ky += Math.sin(p.f) * RS.DASH * 0.8; }
    g.act(p.id);
  }
  if (jump && !stunned && p.z === 0) ai.vz = RS.JUMP_V;
  ai.vz -= RS.GRAV * dt;
  p.z = Math.max(0, p.z + ai.vz * dt);
  if (p.z === 0) ai.vz = Math.max(0, ai.vz);
  p.x += (ai.vx + ai.kx) * dt; p.y += (ai.vy + ai.ky) * dt;
  if (r.mode === 'avalanche' && p.z === 0) p.y += RS.AVA.slide * dt;
  const R = RS.R;
  if (lay.open) { p.x = Math.max(-150, Math.min(lay.w + 150, p.x)); p.y = Math.max(-150, Math.min(lay.h + 150, p.y)); }
  else { p.x = Math.max(R, Math.min(lay.w - R, p.x)); p.y = Math.max(R, Math.min(lay.h - R, p.y)); }
  if (r.mode === 'bomb') for (const q of lay.pillars) {
    const ex = p.x - q.x, ey = p.y - q.y, e = Math.hypot(ex, ey);
    if (e < q.r + R) { p.x = q.x + ex / e * (q.r + R); p.y = q.y + ey / e * (q.r + R); }
  }
  if (r.mode === 'obstacle') {
    const b = { x: p.x, y: p.y, z: p.z, kx: ai.kx, ky: ai.ky };
    const ev = RS.courseCollide(lay.course, b, t);
    p.x = b.x; p.y = b.y; ai.kx = b.kx; ai.ky = b.ky;
    if (ev === 'hit') ai.stun = now + 320;
    if (ev === 'pit') {
      const fl = lay.course.flags.filter(x => x <= p.x + 1).pop() || 60;
      Object.assign(p, { x: fl, y: 250 + Math.random() * 200, z: 0 }); Object.assign(ai, { kx: 0, ky: 0, vx: 0, vy: 0, vz: 0, stun: now + 800 });
    }
  }
  if (r.mode === 'run' && RS.runCollide(lay.track, p) === 'hit') { ai.stun = now + 260; ai.vx = 0; }
  if (p.z > 0 && !p.airSince) p.airSince = now;
  if (p.z === 0) p.airSince = 0;
  p.posAt = now;
}

// A dive or hook hit a bot: the browsers are told through ry:knock, the bot feels it here.
function knockBot(p, vx, vy, now) {
  const ai = p.ai || (p.ai = freshBrain());
  ai.kx += vx; ai.ky += vy; ai.stun = now + 220;
}

module.exports = { SKILL, NAMES, botStep, knockBot, freshBrain };
