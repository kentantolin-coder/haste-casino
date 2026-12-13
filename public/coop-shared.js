// Better Together: the levels and the platform physics, shared by the server and the browser.
// Each browser moves its own character with step(); the server runs the world (crates, switches, gates,
// crumbling floors, the rising ink, checkpoints, the exit) from the positions the browsers report.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const T = 32; // tile size
  // Jumps reach about 2.5 tiles, so a 3-tile wall needs a partner's head and 4 tiles a crate as well.
  const P = { G: 1900, RUN: 200, ACC: 2400, AIR: 1700, JUMP: 585, CUT: 0.42, MAXFALL: 950, W: 20, H: 28,
    CLIMB: 150, COYOTE: 0.09, BUFFER: 0.12, BOUNCE: 1000, YANK_RANGE: 10 * T };
  const ROLES = {
    lumo: { name: 'Lumo', emoji: '🏮', power: 'Pull', color: '#ffc94a', does: 'carries crates and pulls Fen across gaps' },
    fen: { name: 'Fen', emoji: '🦊', power: 'Grow', color: '#ff8a3c', does: 'grows vines, bridges and bouncy flowers from seeds' },
  };
  const GATE_DELAY = 1200; // a gate stays open this long after its switches are let go
  const CRUMBLE_MS = 450, CRUMBLE_BACK_MS = 3000;

  // ---------------------------------------------------------------- levels
  // Glyphs: # rock, ~ crumbly floor, = ledge you can jump up through, ^ thorns, a-d switch, A-D gate
  // (open while every switch of its letter is pressed), k crate, v vine seed, > < bridge seeds,
  // * flower seed, F checkpoint, E exit door, 1 Lumo's start, 2 Fen's start, m-t signs.
  function build(w, h, fn) {
    const g = Array.from({ length: h }, () => Array(w).fill('.'));
    const fill = (x0, y0, x1, y1, c) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c; };
    const put = (x, y, c) => { g[y][x] = c; };
    fn(fill, put);
    return g.map(r => r.join(''));
  }
  const LEVELS = [
    {
      name: 'First Light', sub: 'Learn the ropes together',
      map: build(70, 14, (fill, put) => {
        fill(0, 12, 69, 13, '#');
        put(2, 11, '1'); put(4, 11, '2'); put(7, 11, 'm');
        fill(11, 11, 69, 11, '#');
        fill(15, 10, 69, 10, '#');
        // a wall too tall to jump alone, with a gate the far switch opens
        put(21, 7, '#'); put(22, 7, '#'); fill(21, 8, 22, 9, 'A');
        put(18, 9, 'n'); put(26, 9, 'a'); put(28, 9, 'o');
        // a crate for the switch that holds the next gate open
        put(31, 9, 'p'); put(33, 9, 'k'); put(35, 9, 'b');
        fill(47, 0, 47, 4, '#'); fill(47, 5, 47, 9, 'B');
        // a cliff and a vine seed
        put(53, 9, 'q'); put(57, 9, 'v');
        fill(58, 4, 69, 9, '#');
        put(61, 3, 'r');
        fill(65, 2, 66, 3, 'E');
      }),
      signs: {
        m: 'Move with ← → (or A D) and jump with Space. Each of you has a power: press E to use it.',
        n: 'Too tall to jump? Stand still and let your partner jump on your head!',
        o: 'Stand on the switch to open the gate for your partner.',
        p: 'Lumo: press E next to the crate to pick it up, and E again to put it down. Leave it on the switch!',
        q: 'Fen: press E next to the seed to grow a vine. Climb it with ↑ (or W).',
        r: 'Both of you step into the door to finish!',
      },
    },
    {
      name: 'Bramble Bridges', sub: 'Thorns, crumbly floors and a gap too wide to jump',
      map: build(80, 14, (fill, put) => {
        fill(0, 10, 8, 13, '#');
        put(2, 9, '1'); put(4, 9, '2'); put(6, 9, 'm'); put(8, 9, '>');
        fill(9, 13, 16, 13, '#'); fill(9, 12, 16, 12, '^');
        fill(17, 9, 26, 13, '#');
        put(20, 8, 'F'); put(23, 8, 'n');
        fill(27, 13, 36, 13, '#'); fill(27, 12, 36, 12, '^'); fill(27, 9, 36, 9, '~');
        fill(37, 9, 44, 13, '#');
        put(38, 8, 'F'); put(40, 8, 'o');
        fill(45, 13, 50, 13, '#'); fill(45, 12, 50, 12, '^');
        fill(42, 6, 52, 6, '#');
        fill(51, 9, 79, 13, '#');
        put(54, 8, 'p'); put(56, 8, 'c'); put(58, 8, 'c');
        fill(61, 0, 61, 3, '#'); fill(61, 4, 61, 8, 'C');
        put(63, 8, 'q'); put(66, 8, '*');
        fill(63, 4, 76, 4, '=');
        fill(72, 2, 73, 3, 'E');
      }),
      signs: {
        m: 'Fen: grow a bridge over the thorns (E by the seed).',
        n: 'Crumbly floor! It drops away a moment after you step on it. Keep running.',
        o: 'Too wide to jump. Lumo, get on the high ledge (jump off Fen\'s head), cross, then press E to pull Fen over to you.',
        p: 'This gate needs both switches pressed at once. Then run!',
        q: 'Fen: grow a bouncy flower and jump on it.',
      },
    },
    {
      name: 'The Rising Ink', sub: 'Climb before the ink catches you',
      ink: { delay: 6000, speed: 8, catchUp: 45, lead: 10, reset: 8 }, // px/s; catches up when more than `lead` rows behind
      map: build(24, 44, (fill, put) => {
        fill(0, 0, 0, 43, '#'); fill(23, 0, 23, 43, '#'); fill(1, 42, 22, 43, '#');
        put(3, 41, '1'); put(5, 41, '2'); put(8, 41, 'm');
        fill(8, 40, 12, 40, '='); fill(14, 38, 18, 38, '='); fill(9, 36, 13, 36, '='); fill(7, 34, 11, 34, '=');
        fill(1, 32, 6, 32, '#');
        put(2, 31, 'v'); put(4, 31, 'F'); put(6, 31, 'n');
        fill(3, 24, 10, 24, '#');
        put(4, 23, 'F'); put(6, 23, 'o'); put(8, 23, 'k');
        fill(11, 20, 22, 20, '#');
        put(12, 19, 'F'); put(15, 19, 'p'); put(20, 19, '*');
        fill(14, 13, 22, 13, '=');
        fill(17, 11, 18, 12, 'E');
      }),
      signs: {
        m: 'The ink is rising! Jump up the ledges. If either of you is caught, you both go back to the last flag.',
        n: 'Fen: grow the vine, then climb.',
        o: 'Four tiles is too high even off a head. Lumo: put the crate by the wall, Fen stands on it, Lumo jumps off Fen\'s head, then pulls Fen up with E.',
        p: 'Fen: one more bouncy flower to the door!',
      },
    },
  ];

  // ---------------------------------------------------------------- parsing
  function parse(i) {
    const L = LEVELS[i], h = L.map.length, w = Math.max(...L.map.map(r => r.length));
    const cells = [], lv = { i, name: L.name, sub: L.sub, w, h, cells, crates: [], seeds: [], plates: {}, gates: {}, flags: [], exits: [], signs: [], spawns: {}, ink: L.ink || null };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = L.map[y][x] || '.', idx = y * w + x;
      let keep = '.';
      if ('#~=^'.includes(c)) keep = c;
      else if (/[A-D]/.test(c)) { keep = c; (lv.gates[c] ||= []).push(idx); }
      else if (/[a-d]/.test(c)) (lv.plates[c.toUpperCase()] ||= []).push(idx);
      else if (c === 'k') lv.crates.push({ x: x * T, y: y * T });
      else if (c === 'v' || c === '>' || c === '<' || c === '*') lv.seeds.push({ id: lv.seeds.length, kind: { v: 'vine', '>': 'right', '<': 'left', '*': 'bloom' }[c], tx: x, ty: y });
      else if (c === 'F') lv.flags.push({ tx: x, ty: y });
      else if (c === 'E') lv.exits.push(idx);
      else if (c === '1') lv.spawns.lumo = { tx: x, ty: y };
      else if (c === '2') lv.spawns.fen = { tx: x, ty: y };
      else if (/[m-t]/.test(c)) lv.signs.push({ tx: x, ty: y, text: L.signs[c] || '' });
      cells.push(keep);
    }
    // what each seed grows into
    for (const s of lv.seeds) s.grow = growth(lv, s);
    return lv;
  }
  const baseSolid = (lv, x, y) => x < 0 || x >= lv.w || (y >= 0 && y < lv.h && /[#~A-D]/.test(lv.cells[y * lv.w + x]));
  function growth(lv, s) {
    const out = [];
    if (s.kind === 'vine') for (let y = s.ty, n = 0; y >= 0 && n < 9 && !baseSolid(lv, s.tx, y); y--, n++) out.push(y * lv.w + s.tx);
    else if (s.kind === 'right' || s.kind === 'left') {
      const d = s.kind === 'right' ? 1 : -1;
      for (let x = s.tx + d, n = 0; n < 12 && !baseSolid(lv, x, s.ty); x += d, n++) out.push(s.ty * lv.w + x);
    } else out.push(s.ty * lv.w + s.tx);
    return out;
  }

  // ---------------------------------------------------------------- the world as both sides see it
  // st: { open: { A: true }, broken: [idx], grown: [seed ids] }
  function world(lv, st = {}) {
    const W = { lv, open: st.open || {}, broken: new Set(st.broken || []), vine: new Set(), bridge: new Set(), bounce: new Set() };
    for (const id of st.grown || []) {
      const s = lv.seeds[id];
      if (!s) continue;
      const set = s.kind === 'vine' ? W.vine : s.kind === 'bloom' ? W.bounce : W.bridge;
      for (const i of s.grow) set.add(i);
    }
    return W;
  }
  function solid(W, x, y) {
    const lv = W.lv;
    if (x < 0 || x >= lv.w) return true;
    if (y < 0 || y >= lv.h) return false;
    const i = y * lv.w + x, c = lv.cells[i];
    if (c === '#') return true;
    if (c === '~') return !W.broken.has(i);
    if (c >= 'A' && c <= 'D') return !W.open[c];
    return W.bridge.has(i);
  }
  const oneWay = (W, x, y) => y >= 0 && y < W.lv.h && x >= 0 && x < W.lv.w && (W.lv.cells[y * W.lv.w + x] === '=' || W.bounce.has(y * W.lv.w + x));
  const cellAt = (W, x, y) => (x < 0 || y < 0 || x >= W.lv.w || y >= W.lv.h ? '#' : W.lv.cells[y * W.lv.w + x]);

  // ---------------------------------------------------------------- one character, one step
  // pl: { x, y, vx, vy, ground, climb, coyote, buffer, fly, face }
  // inp: { l, r, u, d, j (jump held), jp (jump pressed this step) }
  // boxes: crates [{ x, y, w, h }] are solid; heads [{ x, y, w }] can be stood on.
  function fresh(x, y) { return { x, y, vx: 0, vy: 0, ground: false, climb: false, coyote: 0, buffer: 0, fly: 0, face: 1 }; }
  function onVine(W, pl) {
    const cx = Math.floor((pl.x + P.W / 2) / T);
    for (const yy of [pl.y + 4, pl.y + P.H / 2, pl.y + P.H - 2]) if (W.vine.has(Math.floor(yy / T) * W.lv.w + cx)) return true;
    return false;
  }
  function step(pl, inp, W, dt, boxes = [], heads = []) {
    const ev = {};
    // being pulled by Lumo: a straight flight to Lumo that nothing but the end stops
    if (pl.fly > 0) {
      pl.fly -= dt; pl.x += pl.vx * dt; pl.y += pl.vy * dt; pl.ground = false; pl.climb = false;
      if (pl.fly <= 0) { pl.fly = 0; pl.vx *= 0.15; pl.vy = 0; ev.arrive = true; }
      return ev;
    }
    const dir = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
    if (dir) pl.face = dir;
    pl.buffer = inp.jp ? P.BUFFER : Math.max(0, pl.buffer - dt);
    const vine = onVine(W, pl);
    if (pl.climb && !vine) pl.climb = false;
    if (!pl.climb && vine && (inp.u || inp.d) && !inp.jp) { pl.climb = true; pl.vx *= 0.3; }
    // sideways
    const target = dir * P.RUN * (pl.climb ? 0.6 : 1), acc = (pl.ground || pl.climb ? P.ACC : P.AIR) * dt;
    pl.vx = pl.vx < target ? Math.min(target, pl.vx + acc) : Math.max(target, pl.vx - acc);
    // up and down
    if (pl.climb) {
      pl.vy = ((inp.d ? 1 : 0) - (inp.u ? 1 : 0)) * P.CLIMB;
      if (pl.buffer > 0) { pl.climb = false; pl.vy = -P.JUMP * 0.9; pl.buffer = 0; ev.jump = true; }
    } else {
      if (pl.buffer > 0 && (pl.ground || pl.coyote > 0)) { pl.vy = -P.JUMP; pl.buffer = 0; pl.coyote = 0; pl.ground = false; ev.jump = true; }
      if (!inp.j && pl.vy < -P.JUMP * P.CUT && !pl.bouncing) pl.vy = -P.JUMP * P.CUT;
      pl.vy = Math.min(P.MAXFALL, pl.vy + P.G * dt);
    }
    moveX(pl, pl.vx * dt, W, boxes);
    const wasGround = pl.ground;
    const land = moveY(pl, pl.vy * dt, W, boxes, heads);
    pl.ground = !!land;
    if (land) {
      pl.bouncing = false;
      if (!wasGround) ev.land = true;
      if (land === 'bounce') { pl.vy = -P.BOUNCE; pl.ground = false; pl.bouncing = true; ev.bounce = true; }
    }
    if (pl.vy >= 0) pl.bouncing = false;
    pl.coyote = pl.ground || pl.climb ? P.COYOTE : Math.max(0, pl.coyote - dt);
    return ev;
  }
  const overlap = (ax, ay, aw, ah, b) => ax < b.x + b.w && ax + aw > b.x && ay < b.y + b.h && ay + ah > b.y;
  function moveX(pl, dx, W, boxes) {
    if (!dx) return;
    pl.x += dx;
    const t0 = Math.floor(pl.y / T), t1 = Math.floor((pl.y + P.H - 0.01) / T);
    const tx = dx > 0 ? Math.floor((pl.x + P.W - 0.01) / T) : Math.floor(pl.x / T);
    for (let ty = t0; ty <= t1; ty++) if (solid(W, tx, ty)) { pl.x = dx > 0 ? tx * T - P.W : (tx + 1) * T; pl.vx = 0; break; }
    for (const b of boxes) if (overlap(pl.x, pl.y, P.W, P.H, b) && pl.y + P.H > b.y + 4) { pl.x = dx > 0 ? b.x - P.W : b.x + b.w; pl.vx = 0; }
  }
  // returns false, true (landed) or 'bounce'
  function moveY(pl, dy, W, boxes, heads) {
    const prevBottom = pl.y + P.H;
    pl.y += dy;
    const tx0 = Math.floor(pl.x / T), tx1 = Math.floor((pl.x + P.W - 0.01) / T);
    if (dy > 0) {
      const ty = Math.floor((pl.y + P.H - 0.01) / T);
      let land = false;
      for (let tx = tx0; tx <= tx1; tx++) {
        if (solid(W, tx, ty) || (oneWay(W, tx, ty) && prevBottom <= ty * T + 0.5 && !(pl.climb))) {
          land = W.bounce.has(ty * W.lv.w + tx) ? 'bounce' : land || true;
        }
      }
      if (land) { pl.y = ty * T - P.H; pl.vy = 0; return land; }
      for (const b of [...boxes, ...heads.map(hd => ({ x: hd.x, y: hd.y, w: hd.w, h: 4 }))]) {
        if (pl.x < b.x + b.w && pl.x + P.W > b.x && pl.y + P.H > b.y && prevBottom <= b.y + 0.5) { pl.y = b.y - P.H; pl.vy = 0; return true; }
      }
    } else if (dy < 0) {
      const ty = Math.floor(pl.y / T);
      for (let tx = tx0; tx <= tx1; tx++) if (solid(W, tx, ty)) { pl.y = (ty + 1) * T; pl.vy = 0; pl.bouncing = false; return false; }
      for (const b of boxes) if (overlap(pl.x, pl.y, P.W, P.H, b) && prevBottom - P.H >= b.y + b.h - 0.5) { pl.y = b.y + b.h; pl.vy = 0; return false; }
    }
    return false;
  }
  // what kills you: thorns, falling off, or the ink
  function hazard(pl, W, inkY) {
    if (pl.y > W.lv.h * T + 40) return 'fall';
    if (inkY != null && pl.y + P.H > inkY + 6) return 'ink';
    const tx0 = Math.floor((pl.x + 3) / T), tx1 = Math.floor((pl.x + P.W - 3) / T), ty0 = Math.floor(pl.y / T), ty1 = Math.floor((pl.y + P.H - 1) / T);
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      if (cellAt(W, tx, ty) === '^' && pl.y + P.H > ty * T + 14) return 'thorns';
    }
    return null;
  }
  // the straight pull that carries Fen to (tx, ty)
  function yankVelocity(pl, tx, ty) {
    const dx = tx - pl.x, dy = ty - pl.y, t = Math.max(0.25, Math.min(0.6, Math.hypot(dx, dy) / 650));
    return { vx: dx / t, vy: dy / t, t };
  }
  // a closed gate between two points blocks the pull
  function gateBetween(W, ax, ay, bx, by) {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 8);
    for (let k = 1; k < n; k++) {
      const x = Math.floor((ax + (bx - ax) * k / n) / T), y = Math.floor((ay + (by - ay) * k / n) / T), c = cellAt(W, x, y);
      if (c >= 'A' && c <= 'D' && !W.open[c]) return true;
    }
    return false;
  }
  const spawnPos = (lv, role, at) => {
    const s = at || lv.spawns[role];
    return { x: s.tx * T + (T - P.W) / 2 + (at ? (role === 'lumo' ? -10 : 10) : 0), y: (s.ty + 1) * T - P.H };
  };
  return { T, P, ROLES, LEVELS, GATE_DELAY, CRUMBLE_MS, CRUMBLE_BACK_MS, parse, world, solid, oneWay, cellAt, fresh, step, hazard, yankVelocity, gateBetween, spawnPos, onVine };
});
