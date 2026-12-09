// Party Royale: the rules and geometry shared by the server and the browser, so both agree on where the
// tiles, spinning bars and lights are at any moment. Times are in ms from the start of a round.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const R = 17;            // bean radius
  const SPEED = 250;       // units per second
  const DASH = 560, DASH_CD = 1100;
  const JUMP_V = 340, GRAV = 1250; // about half a second in the air, 46 units high
  const COLORS = ['#ff5a5a', '#ff9f1c', '#ffd23f', '#7bd35a', '#2ec4b6', '#3a86ff', '#8e6cff', '#ff6fb5', '#f4f1de', '#6b4f3a', '#3d405b', '#00b4d8'];
  const HATS = ['none', 'cap', 'beanie', 'propeller', 'horns', 'bunny', 'chef', 'flower', 'halo', 'tophat'];
  // the people you play as: an outfit (hero), a skin tone and an accent colour; hats go on the Runner
  const HEROES = ['runner', 'knight', 'ninja', 'wizard', 'pirate', 'robot', 'viking', 'astronaut', 'ranger'];
  const HERO_NAMES = { runner: 'Runner', knight: 'Knight', ninja: 'Ninja', wizard: 'Wizard', pirate: 'Pirate', robot: 'Robot', viking: 'Viking', astronaut: 'Astronaut', ranger: 'Ranger' };
  const SKINS = ['#f6d7c3', '#eabf9a', '#c98e62', '#9a6440', '#6b4129', '#4a2c1c'];

  const MODES = {
    lights: { name: 'Red Light, Green Light', icon: '🚦', kind: 'race', time: 80000,
      rules: ['Run while the stone owl looks away.', 'When its eyes glow red, freeze. Move and you are out.', 'The first {keep} across the line go through.'] },
    bomb: { name: 'Bomb Tag', icon: '💣', kind: 'survive', time: 150000,
      rules: ['Some players start holding a bomb.', 'Touch someone to pass it on. Dive to catch runners.', 'When the fuse runs out, whoever holds a bomb is out.'] },
    tiles: { name: 'Falling Tiles', icon: '⬢', kind: 'survive', time: 110000,
      rules: ['Tiles drop a moment after you step on them.', 'There are two floors. Fall through both and you are out.', 'Keep moving and jump over gaps.'] },
    obstacle: { name: 'Obstacle Rush', icon: '🏁', kind: 'race', time: 130000,
      rules: ['Race past spinning bars, sliding walls, bumpers and pits.', 'Jump over the bars. Fall in a pit and you go back to the last flag.', 'The first {keep} across the line go through.'] },
    glass: { name: 'Glass Bridge', icon: '🌉', kind: 'race', time: 100000,
      rules: ['Cross the chasm by jumping from panel to panel.', 'In every row, one of the two panels is fragile. Step on it and you fall back to the start.', 'Broken panels stay broken and safe panels glow green. The first {keep} across go through.'] },
    jump: { name: 'Jump or Die', icon: '🌀', kind: 'survive', time: 80000,
      rules: ['A bar sweeps around the platform, faster and faster.', 'Jump over it as it passes. Get hit and you are out.', 'A second bar joins later. Don\'t fall off the edge!'] },
    hill: { name: 'King of the Hill', icon: '⛰️', kind: 'race', time: 100000,
      rules: ['Stand in the glowing crown zone to fill your meter. The zone moves around.', 'Your meter fills at half speed while others share the zone. Dive to shove them out.', 'The first {keep} to fill their meter go through.'] },
    coins: { name: 'Coin Rush', icon: '🪙', kind: 'race', time: 90000,
      rules: ['Grab the coins scattered around the yard.', 'Dive into someone to knock a coin out of their pocket.', 'The first {keep} to collect 8 coins go through.'] },
    meteor: { name: 'Meteor Shower', icon: '☄️', kind: 'survive', time: 90000,
      rules: ['Meteors rain down on the crater. A red shadow shows where each one lands.', 'Get out of the shadow before it hits. Jumping won\'t save you!', 'It gets heavier over time. The last {keep} standing go through.'] },
    run: { name: 'Don\'t Stop Running', icon: '🏃', kind: 'survive', time: 100000,
      rules: ['An endless track of hurdles, crates and pits. A wall chases you from behind.', 'The wall keeps getting faster. Jump the hurdles and pits, go around the crates.', 'Get caught or fall in a pit and you are out. The last {keep} running go through.'] },
    bowl: { name: 'Human Bowling', icon: '🎳', kind: 'survive', time: 90000,
      rules: ['Giant bowling balls roll across the lane from every side.', 'An arrow at the edge warns where the next ball comes in. Small balls can be jumped.', 'Get bowled over and you are out. The last {keep} standing go through.'] },
    avalanche: { name: 'Avalanche', icon: '🏔️', kind: 'survive', time: 90000,
      rules: ['The slope keeps sliding you down. Keep pushing uphill!', 'Dodge the tumbling boulders and jump over the rolling logs.', 'Get hit or slide into the snow at the bottom and you are out. The last {keep} go through.'] },
    hook: { name: 'Hook Arena', icon: '🪝', kind: 'survive', time: 120000,
      rules: ['DIVE throws your hook. Hook a rival to yank them toward you.', 'Pull them into the lava pit in the middle or off the edge. The pit keeps growing.', 'Fall in and you are out. The last {keep} standing go through.'] },
    pixel: { name: 'Pixel Detective', icon: '🔍', kind: 'race', time: 96000,
      rules: ['A blocky picture appears on the big screen and slowly gets clearer.', 'Run onto the answer you think it is and press DIVE to lock it in. One guess per picture!', 'Right answers score more the faster you lock them in. The top {keep} after 6 pictures go through.'] },
    virus: { name: 'Virus Outbreak', icon: '🦠', kind: 'survive', time: 75000,
      rules: ['A few players start infected. Infected players are a little faster and spread the virus by touch.', 'Survivors: grab a 💉 cure. Touch an infected player while holding one to cure them. Cure everyone and the virus mutates!', 'When time runs out, anyone still infected is out (the last few to catch it may be spared). Survivors go through.'] },
    safe: { name: 'Safe Spot', icon: '⭐', kind: 'survive', time: 100000,
      rules: ['A symbol appears. Stand on a tile that shows it.', 'When the timer ends, every other tile drops away.', 'It gets faster and there are fewer safe tiles each time.'] },
    arena: { name: 'Battle Arena', icon: '👑', kind: 'final', time: 150000,
      rules: ['Dive into players to knock them back.', 'The platform keeps shrinking. Fall off and you are out.', 'The last one standing wins the crown.'] },
  };
  const PRE = ['lights', 'bomb', 'tiles', 'glass', 'jump', 'hill', 'coins', 'meteor', 'run', 'bowl', 'avalanche', 'hook', 'pixel', 'virus', 'obstacle', 'safe'];
  const PLAYLISTS = { quick: ['lights', 'tiles'], standard: ['lights', 'bomb', 'tiles', 'glass', 'jump'], full: PRE };
  const POINTS = [12, 10, 8, 7, 6, 5, 4, 3, 2]; // then 1 for everyone else who took part
  const SYMBOLS = ['⭐', '🍎', '🌙', '⚡', '💎', '🍀'];

  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ----- Red Light, Green Light -----
  function lightSchedule(seed) {
    const r = rng(seed ^ 0x5151), out = [];
    let t = 0;
    while (t < 200000) {
      out.push([t, 'g']); t += 2200 + r() * 3300;
      out.push([t, 'w']); t += 750;
      out.push([t, 'r']); t += 1800 + r() * 2200;
    }
    return out;
  }
  function lightAt(sched, t) {
    let i = 0;
    while (i + 1 < sched.length && sched[i + 1][0] <= t) i++;
    return { s: t < 0 ? 'g' : sched[i][1], start: sched[i][0], next: sched[i + 1] ? sched[i + 1][0] : Infinity };
  }

  // ----- Falling Tiles: two floors of hexagons -----
  const HEX = 46, RING = 7, HCX = 700, HCY = 700, SQ3 = Math.sqrt(3);
  const hexes = [];
  const hexIndex = new Map();
  for (let q = -RING; q <= RING; q++) for (let r = Math.max(-RING, -q - RING); r <= Math.min(RING, -q + RING); r++) {
    hexIndex.set(q + ',' + r, hexes.length);
    hexes.push({ q, r, x: HCX + HEX * SQ3 * (q + r / 2), y: HCY + HEX * 1.5 * r, ring: Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r)) });
  }
  function hexAt(x, y) {
    const fq = (SQ3 / 3 * (x - HCX) - (y - HCY) / 3) / HEX, fr = (2 / 3 * (y - HCY)) / HEX, fs = -fq - fr;
    let q = Math.round(fq), r = Math.round(fr), s = Math.round(fs);
    const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
    if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
    const i = hexIndex.get(q + ',' + r);
    return i == null ? -1 : i;
  }

  // ----- Safe Spot: a 5x5 grid -----
  const CELL = 170, GRID = 5;
  const cellAt = (x, y) => {
    const c = Math.floor(x / CELL), r = Math.floor(y / CELL);
    return c < 0 || r < 0 || c >= GRID || r >= GRID ? -1 : r * GRID + c;
  };

  // ----- Battle Arena: a shrinking round platform -----
  const ACX = 700, ACY = 700;
  function arenaRadius(t) {
    const lerp = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));
    if (t < 12000) return 620;
    if (t < 80000) return lerp(620, 170, (t - 12000) / 68000);
    if (t < 100000) return 170;
    return lerp(170, 0, (t - 100000) / 40000);
  }

  // ----- Obstacle Rush: a course of sections built from the seed -----
  const SECTION_W = 600, COURSE_H = 700;
  function course(seed) {
    const r = rng(seed ^ 0x0b57), kinds = ['sweep', 'walls', 'pits', 'bumpers', 'sweep2', 'pushers'];
    for (let i = kinds.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }
    const sections = [], flags = [60];
    let x = 450;
    for (const k of kinds) {
      const s = { kind: k, x, sweepers: [], walls: [], pits: [], bumpers: [], pushers: [] };
      const dir = () => (r() < 0.5 ? -1 : 1);
      if (k === 'sweep') s.sweepers.push({ x: x + 300, y: 350, len: 335, w: dir() * (1.3 + r() * 0.6), ph: r() * 6.28 });
      if (k === 'sweep2') {
        const d = dir();
        s.sweepers.push({ x: x + 160, y: 190, len: 205, w: d * (1.6 + r() * 0.5), ph: r() * 6.28 });
        s.sweepers.push({ x: x + 440, y: 510, len: 205, w: -d * (1.6 + r() * 0.5), ph: r() * 6.28 });
      }
      if (k === 'walls') for (let j = 0; j < 3; j++) s.walls.push({ x: x + 110 + j * 190, th: 36, gap: 175, amp: 200 + r() * 40, w: 0.9 + r() * 0.8, ph: r() * 6.28 });
      if (k === 'pits') {
        // three rows of holes, each row leaves a different lane open
        for (let j = 0; j < 3; j++) {
          const open = Math.floor(r() * 3), px = x + 40 + j * 200;
          for (let lane = 0; lane < 3; lane++) if (lane !== open) s.pits.push({ x: px, y: 20 + lane * 225, w: 120, h: 210 });
        }
      }
      if (k === 'bumpers') for (let j = 0; j < 8; j++) s.bumpers.push({ x: x + 70 + (j % 4) * 150 + (j >= 4 ? 75 : 0), y: j >= 4 ? 470 + r() * 120 : 110 + r() * 140, r: 38 + r() * 18 });
      if (k === 'pushers') for (let j = 0; j < 4; j++) s.pushers.push({ x: x + 90 + j * 140, size: 90, amp: 270, w: 1.4 + r() * 0.9, ph: r() * 6.28 });
      sections.push(s);
      x += SECTION_W;
      flags.push(x - 40);
    }
    return { w: x + 450, h: COURSE_H, finish: x + 150, sections, flags: flags.slice(0, -1) };
  }
  const sweeperAngle = (s, t) => s.ph + s.w * t / 1000;
  const wallGap = (w, t) => COURSE_H / 2 + Math.sin(w.ph + w.w * t / 1000) * w.amp;
  const pusherY = (p, t) => COURSE_H / 2 + Math.sin(p.ph + p.w * t / 1000) * p.amp;

  // Moves a bean out of the course's obstacles. b = { x, y, z, kx, ky }; returns 'hit', 'pit' or null.
  function courseCollide(c, b, t) {
    let ev = null;
    for (const s of c.sections) {
      if (b.x < s.x - 360 || b.x > s.x + SECTION_W + 360) continue;
      for (const sw of s.sweepers) {
        if (b.z > 14) continue;
        const a = sweeperAngle(sw, t), ux = Math.cos(a), uy = Math.sin(a);
        const dx = b.x - sw.x, dy = b.y - sw.y, along = Math.max(-sw.len, Math.min(sw.len, dx * ux + dy * uy));
        const px = sw.x + ux * along, py = sw.y + uy * along, ex = b.x - px, ey = b.y - py, d = Math.hypot(ex, ey);
        if (d < R + 9) {
          const nx = d ? ex / d : -uy, ny = d ? ey / d : ux;
          b.x = px + nx * (R + 10); b.y = py + ny * (R + 10);
          const sp = Math.abs(sw.w) * Math.abs(along) + 250;
          b.kx = nx * Math.min(900, sp + 200); b.ky = ny * Math.min(900, sp + 200);
          ev = 'hit';
        }
      }
      for (const w of s.walls) {
        const g = wallGap(w, t);
        if (Math.abs(b.x - w.x) < w.th / 2 + R && Math.abs(b.y - g) > w.gap / 2 - R * 0.6) {
          // inside a wall segment: push out sideways (towards the gap) or back
          const back = b.x < w.x ? w.x - w.th / 2 - R : w.x + w.th / 2 + R;
          b.x = back; b.kx = (b.x < w.x ? -1 : 1) * 160;
        }
      }
      for (const p of s.pushers) {
        const py = pusherY(p, t), hs = p.size / 2;
        const dx = b.x - p.x, dy = b.y - py;
        if (Math.abs(dx) < hs + R && Math.abs(dy) < hs + R) {
          const ox = hs + R - Math.abs(dx), oy = hs + R - Math.abs(dy);
          if (ox < oy) { b.x += Math.sign(dx || 1) * ox; b.kx = Math.sign(dx || 1) * 380; }
          else { b.y += Math.sign(dy || 1) * oy; b.ky = Math.sign(dy || 1) * 620; }
          ev = 'hit';
        }
      }
      for (const m of s.bumpers) {
        const dx = b.x - m.x, dy = b.y - m.y, d = Math.hypot(dx, dy);
        if (d < m.r + R) {
          const nx = d ? dx / d : 1, ny = d ? dy / d : 0;
          b.x = m.x + nx * (m.r + R + 1); b.y = m.y + ny * (m.r + R + 1);
          b.kx = nx * 620; b.ky = ny * 620;
          ev = ev || 'bump';
        }
      }
      if (b.z < 4) for (const p of s.pits) if (b.x > p.x + 6 && b.x < p.x + p.w - 6 && b.y > p.y + 6 && b.y < p.y + p.h - 6) ev = 'pit';
    }
    return ev;
  }

  // ----- Glass Bridge: rows of two panels over a chasm -----
  const GLASS = { rows: 8, x0: 300, step: 180, pw: 130, lanes: [230, 470], ph: 190, startEnd: 262, finishX: 1740, finish: 1770, w: 2100, h: 700 };
  // which panel (row, lane) is under a point, -1 for none; the start and finish platforms count as 'land'
  function glassAt(x, y) {
    if (x < GLASS.startEnd && y > 90 && y < 610) return 'land';
    if (x > GLASS.finishX && y > 90 && y < 610) return 'land';
    const row = Math.floor((x - GLASS.x0) / GLASS.step);
    if (row < 0 || row >= GLASS.rows || x - GLASS.x0 - row * GLASS.step > GLASS.pw) return null;
    const lane = GLASS.lanes.findIndex(ly => Math.abs(y - ly) < GLASS.ph / 2);
    return lane < 0 ? null : [row, lane];
  }

  // ----- Jump or Die: a sweeping bar on a round platform -----
  const JUMP = { cx: 500, cy: 500, r: 380, len: 372, hub: 46, second: 30000 };
  function jumpAngle(t) {
    const s = Math.max(0, t) / 1000, w0 = 1.0, a = 0.04, wmax = 3.3, tc = (wmax - w0) / a;
    return s < tc ? w0 * s + a * s * s / 2 : w0 * tc + a * tc * tc / 2 + wmax * (s - tc);
  }
  // the bars sweeping at time t: [angle, deadly]
  function jumpBars(t) {
    const a = jumpAngle(t), out = [[a, true]];
    if (t > JUMP.second - 3000) out.push([a + Math.PI, t > JUMP.second]);
    return out;
  }

  // ----- the yard: King of the Hill, Coin Rush and Meteor Shower share one open field -----
  const FIELD = { w: 1400, h: 1000 };
  const HILL = { r: 125, goal: 8000, hold: 9000, move: 2200 };
  // where the crown zone is at time t: it rests, then glides to its next spot
  function hillAt(seed, t) {
    const r = rng(seed ^ 0x4111), pts = [];
    for (let i = 0; i < 16; i++) pts.push({ x: 260 + r() * (FIELD.w - 520), y: 230 + r() * (FIELD.h - 460) });
    pts[0] = { x: FIELD.w / 2, y: FIELD.h / 2 };
    const seg = HILL.hold + HILL.move, i = Math.min(15, Math.floor(Math.max(0, t) / seg)), k = (Math.max(0, t) - i * seg - HILL.hold) / HILL.move;
    const a = pts[i], b = pts[Math.min(15, i + 1)];
    if (k <= 0) return { x: a.x, y: a.y, r: HILL.r, moving: false, next: b };
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, r: HILL.r, moving: true, next: b };
  }
  const COIN = { goal: 8, reach: 30 };
  const METEOR = { warn: 1600 };
  // every meteor of a round: [impact time, x, y, radius]; they come faster and bigger as time goes on
  function meteors(seed) {
    const r = rng(seed ^ 0x3e7e), out = [];
    let t = 2500;
    while (t < 100000) {
      const k = Math.min(1, t / 70000);
      out.push([Math.round(t), Math.round(60 + r() * (FIELD.w - 120)), Math.round(60 + r() * (FIELD.h - 120)), Math.round(62 + k * 48 + r() * 20)]);
      t += (950 - k * 700) * (0.6 + r() * 0.8);
    }
    return out;
  }

  // ----- Don't Stop Running: a long track and a wall that chases you, faster and faster -----
  const RUN = { h: 700, w: 28000, start: 500 };
  function runWall(t) { const s = Math.max(0, t) / 1000; return -350 + 110 * s + 2 * s * s; } // speed 110 → 510 units/s: even a perfect run is caught by about 75 s
  function runTrack(seed) {
    const r = rng(seed ^ 0x2a11), out = [];
    let x = RUN.start + 300;
    while (x < RUN.w - 400) {
      const k = r();
      if (k < 0.35) out.push({ k: 'hurdle', x, w: 26, y: 0, h: RUN.h });                    // full width: jump it
      else if (k < 0.6) { const h = 180 + r() * 220, y = r() * (RUN.h - h); out.push({ k: 'crate', x, w: 70 + r() * 40, y, h }); } // go around
      else { const w = 60 + r() * 45, full = r() < 0.4, h = full ? RUN.h : 260 + r() * 240, y = full ? 0 : r() * (RUN.h - h); out.push({ k: 'pit', x, w, y, h }); }
      x += 260 + r() * 260;
    }
    return out;
  }
  // stops the runner at crates and stumbles them on hurdles they did not jump; returns 'hit' on a hurdle
  function runCollide(track, b) {
    let ev = null;
    for (const o of track) {
      if (o.x > b.x + 80) break;
      if (o.x + o.w < b.x - 80 || o.k === 'pit') continue;
      if (b.x + R < o.x || b.x - R > o.x + o.w || b.y + R < o.y || b.y - R > o.y + o.h) continue;
      if (o.k === 'hurdle') { if (b.z < 22) { b.x = o.x - R - 1; ev = 'hit'; } continue; }
      // a crate: push out the shortest way
      const pushes = [[o.x - R - b.x, 0], [o.x + o.w + R - b.x, 0], [0, o.y - R - b.y], [0, o.y + o.h + R - b.y]].sort((a, c) => Math.abs(a[0] + a[1]) - Math.abs(c[0] + c[1]));
      b.x += pushes[0][0]; b.y += pushes[0][1];
    }
    return ev;
  }
  function runPit(track, x, y) { return track.some(o => o.k === 'pit' && x > o.x + 4 && x < o.x + o.w - 4 && y > o.y + 4 && y < o.y + o.h - 4); }

  // ----- Human Bowling: balls cross the lane in straight lines -----
  const BOWL = { w: 1400, h: 1000, warn: 1300 };
  function bowlBalls(seed) {
    const r = rng(seed ^ 0xb0b1), out = [];
    let t = 2500;
    while (t < 100000) {
      const k = Math.min(1, t / 70000), side = Math.floor(r() * 4), big = r() < 0.75;
      const rad = big ? 70 + r() * 40 : 40, speed = 380 + k * 320 + r() * 150;
      const across = side < 2 ? BOWL.w : BOWL.h, along = side < 2 ? BOWL.h : BOWL.w, off = 80 + r() * (along - 160);
      out.push({ t: Math.round(t), side, off: Math.round(off), r: Math.round(rad), v: Math.round(speed), len: across + rad * 2 });
      t += (1500 - k * 1050) * (0.6 + r() * 0.8);
    }
    return out;
  }
  // where ball b is at time t (or null when it is not on the lane)
  function bowlAt(b, t) {
    const d = (t - b.t) / 1000 * b.v;
    if (d < 0 || d > b.len) return null;
    const p = d - b.r;
    if (b.side === 0) return { x: p, y: b.off };
    if (b.side === 1) return { x: BOWL.w - p, y: b.off };
    if (b.side === 2) return { x: b.off, y: p };
    return { x: b.off, y: BOWL.h - p };
  }

  // ----- Avalanche: a slope that slides you down while boulders and logs come tumbling -----
  const AVA = { w: 1200, h: 1400, slide: 70, snow: 1290, warn: 1200 };
  function avaRocks(seed) {
    const r = rng(seed ^ 0xa7a1), out = [];
    let t = 2000;
    while (t < 100000) {
      const k = Math.min(1, t / 70000), log = r() < 0.3;
      if (log) { const w = 280 + r() * 340; out.push({ t: Math.round(t), log: true, x: Math.round(r() * (AVA.w - w)), w: Math.round(w), r: 22, v: Math.round(240 + k * 180) }); }
      else out.push({ t: Math.round(t), log: false, x: Math.round(70 + r() * (AVA.w - 140)), r: Math.round(42 + r() * 38), v: Math.round(300 + k * 260 + r() * 120), wob: r() * 6 });
      t += (1100 - k * 750) * (0.6 + r() * 0.8);
    }
    return out;
  }
  function avaAt(o, t) {
    const d = (t - o.t) / 1000 * o.v - 60;
    if (d < -60 || d > AVA.h + 160) return null;
    if (o.log) return { x: o.x, y: d };
    return { x: o.x + Math.sin(d / 90 + o.wob) * 40, y: d };
  }

  // ----- Hook Arena: a round platform with a lava pit that grows -----
  const HOOK = { cx: 700, cy: 700, r: 560, range: 480, pull: 980 };
  function hookPit(t) { return Math.min(420, 110 + Math.max(0, t) / 1000 * 3.6); } // 110 → 420 over about 86 s

  // ----- Pixel Detective: a picture sharpens on the big screen, four answer pads below it -----
  const PIXEL = { w: 1400, h: 1000, screen: { x: 500, y: 40, s: 400 }, pads: [95, 405, 715, 1025].map(x => ({ x, y: 600, w: 280, h: 300 })),
    count: 6, ask: 11000, show: 3500, lead: 2500 };
  // [picture, answer]: pictures are emoji drawn big, so every phone and computer can show them
  const PICS = [['🍕', 'Pizza'], ['🐱', 'Cat'], ['🚗', 'Car'], ['🏠', 'House'], ['🍌', 'Banana'], ['🐶', 'Dog'], ['🌵', 'Cactus'], ['⚽', 'Football'],
    ['🎸', 'Guitar'], ['🦄', 'Unicorn'], ['🍔', 'Burger'], ['🚀', 'Rocket'], ['🐢', 'Turtle'], ['🌈', 'Rainbow'], ['🍦', 'Ice cream'], ['🦒', 'Giraffe'],
    ['🐙', 'Octopus'], ['🎂', 'Cake'], ['🚲', 'Bicycle'], ['🍉', 'Watermelon'], ['🐧', 'Penguin'], ['🦋', 'Butterfly'], ['🍓', 'Strawberry'], ['🎃', 'Pumpkin'],
    ['⛄', 'Snowman'], ['🌻', 'Sunflower'], ['🐘', 'Elephant'], ['🍩', 'Donut'], ['✈️', 'Airplane'], ['🦀', 'Crab'], ['🐝', 'Bee'], ['🍄', 'Mushroom'],
    ['🦊', 'Fox'], ['🐸', 'Frog'], ['⏰', 'Alarm clock'], ['🎈', 'Balloon'], ['🔑', 'Key'], ['🌋', 'Volcano'], ['🐳', 'Whale'], ['🍒', 'Cherries'],
    ['🦁', 'Lion'], ['🐼', 'Panda'], ['🍎', 'Apple'], ['🥕', 'Carrot'], ['🚁', 'Helicopter'], ['⛵', 'Sailboat'], ['🎁', 'Present'], ['🏰', 'Castle']];
  // answer pad under a point, or -1
  // (m widens the pads a little: the server sees a runner a moment late, so stepping on and pressing DIVE at once still counts)
  function padAt(x, y, m = 0) { return PIXEL.pads.findIndex(p => x > p.x - m && x < p.x + p.w + m && y > p.y - m && y < p.y + p.h + m); }
  // how many blocks across the picture is, t ms into a question: 3 blocks at first, sharp by the end
  function pixelCells(t) { const f = Math.max(0, Math.min(1, t / PIXEL.ask)); return f >= 0.97 ? 0 : Math.round(3 * Math.pow(2, f * 5.6)); }
  // score for a right answer locked in t ms into a question
  function pixelScore(t) { return 100 + Math.round(100 * Math.max(0, 1 - t / PIXEL.ask)); }

  // ----- Virus Outbreak -----
  const VIRUS = { w: 1400, h: 1000, cureReach: 30, maxCures: 4, every: 3500, boost: 1.12 };

  // ----- Bomb Tag arena -----
  const BOMB = { w: 1600, h: 1100, pillars: [{ x: 420, y: 330, r: 62 }, { x: 1180, y: 330, r: 62 }, { x: 420, y: 770, r: 62 }, { x: 1180, y: 770, r: 62 }, { x: 800, y: 550, r: 85 }] };

  // Size of each mode's world, used for clamping and the camera.
  function layout(mode, seed) {
    if (mode === 'lights') return { w: 2600, h: 900, finish: 2280, watcher: { x: 2470, y: 450 }, sched: lightSchedule(seed) };
    if (mode === 'bomb') return { w: BOMB.w, h: BOMB.h, pillars: BOMB.pillars };
    if (mode === 'tiles') return { w: 1400, h: 1400, open: true };
    if (mode === 'obstacle') { const c = course(seed); return { w: c.w, h: c.h, finish: c.finish, course: c }; }
    if (mode === 'safe') return { w: CELL * GRID, h: CELL * GRID };
    if (mode === 'glass') return { w: GLASS.w, h: GLASS.h, finish: GLASS.finish };
    if (mode === 'jump') return { w: 1000, h: 1000, open: true };
    if (mode === 'arena') return { w: 1400, h: 1400, open: true };
    if (mode === 'run') return { w: RUN.w, h: RUN.h, track: runTrack(seed) };
    if (mode === 'bowl') return { w: BOWL.w, h: BOWL.h, balls: bowlBalls(seed) };
    if (mode === 'avalanche') return { w: AVA.w, h: AVA.h, rocks: avaRocks(seed) };
    if (mode === 'hook') return { w: 1400, h: 1400, open: true };
    if (mode === 'hill' || mode === 'coins') return { w: FIELD.w, h: FIELD.h };
    if (mode === 'meteor') return { w: FIELD.w, h: FIELD.h, meteors: meteors(seed) };
    if (mode === 'pixel') return { w: PIXEL.w, h: PIXEL.h };
    if (mode === 'virus') return { w: VIRUS.w, h: VIRUS.h };
    return { w: 1000, h: 1000 };
  }

  function spawns(mode, n, seed) {
    const r = rng(seed ^ 0x77), out = [];
    if (mode === 'lights' || mode === 'obstacle') {
      const rows = Math.max(6, Math.ceil(n / 3)), h = mode === 'lights' ? 900 : COURSE_H;
      for (let i = 0; i < n; i++) out.push({ x: 70 + (i % 3) * 55 + (Math.floor(i / 3) % 2) * 25, y: 60 + (Math.floor(i / 3) + 0.5) * ((h - 120) / Math.ceil(n / 3)) });
      void rows;
    } else if (mode === 'tiles') {
      const pool = hexes.map((h, i) => i).filter(i => hexes[i].ring >= 1 && hexes[i].ring <= 5);
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      for (let i = 0; i < n; i++) { const h = hexes[pool[i % pool.length]]; out.push({ x: h.x, y: h.y }); }
    } else if (mode === 'glass') {
      for (let i = 0; i < n; i++) out.push({ x: 50 + (i % 4) * 55, y: 130 + (Math.floor(i / 4) + 0.5) * (440 / Math.ceil(n / 4)) });
    } else if (mode === 'jump') {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: JUMP.cx + Math.cos(a) * 240, y: JUMP.cy + Math.sin(a) * 240 }); }
    } else if (mode === 'safe') {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: 425 + Math.cos(a) * 300, y: 425 + Math.sin(a) * 300 }); }
    } else if (mode === 'run') {
      for (let i = 0; i < n; i++) out.push({ x: 200 + (i % 5) * 50, y: 50 + (Math.floor(i / 5) + 0.5) * ((RUN.h - 100) / Math.ceil(n / 5)) });
    } else if (mode === 'bowl') {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: BOWL.w / 2 + Math.cos(a) * 330, y: BOWL.h / 2 + Math.sin(a) * 230 }); }
    } else if (mode === 'avalanche') {
      for (let i = 0; i < n; i++) out.push({ x: 120 + (i % 10) * ((AVA.w - 240) / 9), y: 520 + Math.floor(i / 10) * 70 });
    } else if (mode === 'hook') {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: HOOK.cx + Math.cos(a) * 380, y: HOOK.cy + Math.sin(a) * 380 }); }
    } else if (mode === 'pixel') {
      for (let i = 0; i < n; i++) out.push({ x: 120 + (i % 10) * 129, y: 490 + Math.floor(i / 10) * 40 });
    } else if (mode === 'hill' || mode === 'coins' || mode === 'meteor' || mode === 'virus') {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: FIELD.w / 2 + Math.cos(a) * 520, y: FIELD.h / 2 + Math.sin(a) * 360 }); }
    } else if (mode === 'bomb') {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: 800 + Math.cos(a) * 560, y: 550 + Math.sin(a) * 380 }); }
    } else {
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: ACX + Math.cos(a) * 430, y: ACY + Math.sin(a) * 430 }); }
    }
    return out;
  }

  return { PIXEL, PICS, padAt, pixelCells, pixelScore, VIRUS, HEROES, HERO_NAMES, SKINS, RUN, runWall, runTrack, runCollide, runPit, BOWL, bowlBalls, bowlAt, AVA, avaRocks, avaAt, HOOK, hookPit, FIELD, HILL, hillAt, COIN, METEOR, meteors, POINTS, GLASS, glassAt, JUMP, jumpAngle, jumpBars, R, SPEED, DASH, DASH_CD, JUMP_V, GRAV, COLORS, HATS, MODES, PRE, PLAYLISTS, SYMBOLS, rng, lightSchedule, lightAt,
    HEX, hexes, hexAt, CELL, GRID, cellAt, ACX, ACY, arenaRadius, course, courseCollide, sweeperAngle, wallGap, pusherY, layout, spawns, COURSE_H, SECTION_W };
});
