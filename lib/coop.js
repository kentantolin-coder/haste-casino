// Better Together: a co-op platformer for duos. In each duo one player is Lumo (carries crates, pulls Fen
// across) and the other is Fen (grows vines, bridges and bouncy flowers). A room holds up to 15 duos (30
// players): every duo plays its own copy of the levels at the same time, a race to the last door.
// Each browser moves its own character (public/coop-shared.js step()) and reports where it is; the server
// runs each duo's world from those positions: crates, switches, gates, crumbly floors, ink, flags and exits.
const crypto = require('crypto');
const CS = require('../public/coop-shared.js');
const { T, P } = CS;

const MAX_PLAYERS = 30;
const MAX_DUOS = 15;
const CLEAR_MS = 5000;
const ROLES = ['lumo', 'fen'];
const LIMITS = [0, 10, 20, 30, 45]; // race time limits in minutes (0: none)
const fin = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : null);
const hit = (b, r) => b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y;

// stars for a cleared level: one for the clear, one for beating par, one for no falls
function starsFor(level, ms, deaths) {
  const par = (CS.LEVELS[level] || {}).par || 60;
  return 1 + (ms <= par * 1000 ? 1 : 0) + (deaths === 0 ? 1 : 0);
}

// ---------------------------------------------------------------- one duo's run through the levels
class Run {
  constructor(room, k, seat) {
    this.room = room; this.k = k;
    this.roles = { lumo: seat.lumo, fen: seat.fen };
    this.times = [];
    this.pos = {};
    this.phase = 'play';
    this.startLevel = room.settings.start;
    this.runStart = room.clock();
    this.total = null; this.doneAt = null;
  }
  clock() { return this.room.clock(); }
  ev(e) { this.room.events.push({ ...e, duo: this.k }); }
  roleOf(id) { return ROLES.find(r => this.roles[r] === id) || null; }

  load(i) {
    const lv = this.lv = CS.parse(i);
    this.level = i;
    this.phase = 'play';
    this.levelStart = this.lastTick = this.clock();
    this.crates = lv.crates.map((c, k) => ({ k, x: c.x, y: c.y, vy: 0, home: { ...c }, by: null }));
    this.grown = [];
    this.open = {};      // gate letter -> open until (ms)
    this.broken = {};    // cell -> when it comes back; touched: cell -> when stepped on
    this.touched = {};
    this.cp = null;      // checkpoint: the last new flag either of you touched
    this.flagsHit = [];
    this.yankReady = 0;
    this.deaths = 0;
    this.lastDeath = {};
    this.inkY = lv.ink ? lv.h * T + 40 : null;
    this.inkFrom = this.levelStart + (lv.ink ? lv.ink.delay : 0);
    // the Gloom: a wall of dark that follows you in from the left
    this.gloomX = lv.chase ? -2 * T : null;
    this.gloomFrom = this.levelStart + (lv.chase ? lv.chase.delay : 0);
    this.items = lv.items.map(it => ({ ...it, back: 0 })); // back: when a taken power-up returns
    this.buff = { lumo: null, fen: null };                  // power-ups held: role -> { kind, until }
    this.boss = lv.boss ? { hp: lv.boss.hp, max: lv.boss.hp, st: 'intro', t0: this.levelStart, ph: 0, seed: 1 } : null;
    for (const r of ROLES) this.respawn(r, true);
    this.room.dirty = true;
  }
  spawnFor(role) {
    const f = this.cp != null ? this.lv.flags[this.cp] : null;
    return CS.spawnPos(this.lv, role, f);
  }
  respawn(role, quiet) {
    const s = this.spawnFor(role), n = ((this.pos[role] || {}).n || 0) + 1;
    this.pos[role] = { x: s.x, y: s.y, vx: 0, vy: 0, f: 1, c: 0, n, at: this.clock() };
    const id = this.roles[role];
    if (id) this.ev({ k: 'spawn', to: this.room.pub(id), x: s.x, y: s.y, n, quiet: !!quiet });
    // a carried crate is dropped where it is
    for (const c of this.crates || []) if (c.by === role) c.by = null;
  }
  // the browser's report of where its character is
  move(role, d) {
    if (this.phase !== 'play' || !d || typeof d !== 'object') return;
    const lv = this.lv, x = fin(d.x, -T, lv.w * T), y = fin(d.y, -T * 20, lv.h * T + 400);
    if (x == null || y == null) return;
    const p = this.pos[role];
    // ignore reports from before the last respawn (still in flight)
    if ((Number(d.n) || 0) < p.n) return;
    Object.assign(p, { x, y, vx: fin(d.vx, -1500, 1500) || 0, vy: fin(d.vy, -1500, 1500) || 0, f: d.f < 0 ? -1 : 1, c: d.c ? 1 : 0, g: d.g ? 1 : 0, at: this.clock() });
  }
  die(role) {
    if (this.phase !== 'play') return null;
    const now = this.clock();
    if (now - (this.lastDeath[role] || 0) < 600) return null; // one death at a time
    this.lastDeath[role] = now;
    this.deaths++;
    this.buff[role] = null;
    this.ev({ k: 'die', role });
    if (this.lv.ink || this.lv.chase) {
      // ink and Gloom levels: both go back to the flag, and the ink or the Gloom drops back
      for (const r of ROLES) this.respawn(r);
      if (this.lv.ink) this.resetInk(); else this.resetGloom();
      for (const c of this.crates) Object.assign(c, { x: c.home.x, y: c.home.y, vy: 0, by: null });
    } else this.respawn(role);
    return null;
  }
  resetInk() {
    const f = this.cp != null ? this.lv.flags[this.cp] : this.lv.spawns.lumo;
    this.inkY = Math.min(this.lv.h * T + 40, (f.ty + 1) * T + this.lv.ink.reset * T);
    this.inkFrom = this.clock() + 2500;
  }
  resetGloom() {
    const f = this.cp != null ? this.lv.flags[this.cp] : this.lv.spawns.lumo;
    this.gloomX = Math.max(-2 * T, (f.tx - this.lv.chase.reset) * T);
    this.gloomFrom = this.clock() + 2500;
  }
  respawnMe(role) { if (this.phase === 'play') { this.respawn(role); this.ev({ k: 'reset', role }); } return null; }

  // ---- powers
  power(role, id) {
    if (this.phase !== 'play') return null;
    const me = this.pos[role], cx = me.x + P.W / 2, cy = me.y + P.H / 2;
    const dist = (x, y) => Math.hypot(x - cx, y - cy);
    if (role === 'fen') {
      const s = this.lv.seeds.filter(s => !this.grown.includes(s.id)).map(s => ({ s, d: dist((s.tx + 0.5) * T, (s.ty + 0.5) * T) })).sort((a, b) => a.d - b.d)[0];
      if (!s || s.d > T * 1.8) { this.ev({ k: 'fizzle', role }); return null; }
      this.grown.push(s.s.id);
      this.ev({ k: 'grow', seed: s.s.id, kind: s.s.kind });
      this.room.dirty = true;
      return null;
    }
    // Lumo: put down what's carried, else pick up a crate, else pull Fen over
    const held = this.crates.find(c => c.by === 'lumo');
    if (held) {
      const W = this.worldNow();
      const tx = Math.floor((cx + me.f * T * 0.9) / T), ty = Math.floor((me.y + P.H - 1) / T);
      const free = !CS.solid(W, tx, ty) && !this.crates.some(o => o !== held && o.x < (tx + 1) * T && o.x + T > tx * T && o.y < (ty + 1) * T && o.y + T > ty * T);
      held.x = free ? tx * T : Math.round(cx - T / 2);
      held.y = free ? (ty + 1) * T - T : me.y - T;
      held.vy = 0; held.by = null;
      this.ev({ k: 'drop', crate: held.k });
      return null;
    }
    const c = this.crates.map(c => ({ c, d: dist(c.x + T / 2, c.y + T / 2) })).sort((a, b) => a.d - b.d)[0];
    if (c && c.d < T * 1.5) { c.c.by = 'lumo'; this.ev({ k: 'lift', crate: c.c.k }); return null; }
    const fen = this.pos.fen, now = this.clock();
    if (this.roles.fen && Math.hypot(fen.x - me.x, fen.y - me.y) < P.YANK_RANGE && now >= this.yankReady) {
      if (CS.gateBetween(this.worldNow(), fen.x + P.W / 2, fen.y + P.H / 2, cx, cy)) { this.ev({ k: 'fizzle', role, why: 'gate' }); return null; }
      this.yankReady = now + 1200;
      this.ev({ k: 'yank', to: this.room.pub(this.roles.fen), x: me.x, y: me.y - 6, from: 'lumo' });
      return null;
    }
    this.ev({ k: 'fizzle', role });
    return null;
  }

  // ---- the world
  worldNow() {
    const now = this.clock();
    const open = {};
    for (const [g, until] of Object.entries(this.open)) if (until > now) open[g] = true;
    return CS.world(this.lv, { open, broken: Object.keys(this.broken).map(Number), grown: this.grown });
  }
  bodies() {
    const out = [];
    for (const r of ROLES) if (this.pos[r]) out.push({ x: this.pos[r].x, y: this.pos[r].y, w: P.W, h: P.H, role: r });
    for (const c of this.crates) out.push({ x: c.x, y: c.y, w: T, h: T, crate: c.k });
    return out;
  }
  tick() {
    if (this.phase === 'done') return false;
    if (this.phase === 'clear') {
      if (this.clock() < this.nextAt) return false;
      if (this.level + 1 < CS.LEVELS.length) this.load(this.level + 1);
      else this.finish();
      return true;
    }
    const now = this.clock(), lv = this.lv;
    const dt = Math.min(0.2, (now - (this.lastTick || now)) / 1000);
    this.lastTick = now;
    const bodies = this.bodies();
    // switches and gates
    const pressed = new Set();
    const plateBox = i => ({ x: (i % lv.w) * T + 2, y: Math.floor(i / lv.w) * T + T - 10, w: T - 4, h: 12 });
    for (const [g, cells] of Object.entries(lv.plates)) {
      for (const i of cells) if (bodies.some(b => hit(b, plateBox(i)))) pressed.add(i);
      if (cells.every(i => pressed.has(i))) this.open[g] = now + lv.gate;
      else if (this.open[g] > now) {
        // a gate never shuts on someone standing in it
        const inGate = (lv.gates[g] || []).some(i => bodies.some(b => hit(b, { x: (i % lv.w) * T, y: Math.floor(i / lv.w) * T, w: T, h: T })));
        if (inGate) this.open[g] = Math.max(this.open[g], now + 300);
      }
    }
    this.pressed = [...pressed];
    // crumbly floor: drops a moment after someone stands on it, and comes back later
    for (const r of ROLES) {
      const p = this.pos[r];
      if (!p) continue;
      const feet = p.y + P.H, ty = Math.floor((feet + 2) / T);
      if (Math.abs(feet - ty * T) > 3) continue;
      for (let tx = Math.floor(p.x / T); tx <= Math.floor((p.x + P.W - 0.01) / T); tx++) {
        const i = ty * lv.w + tx;
        if (lv.cells[i] === '~' && !this.broken[i] && !this.touched[i]) this.touched[i] = now;
      }
    }
    for (const [i, at] of Object.entries(this.touched)) if (now - at >= lv.crumble) { delete this.touched[i]; this.broken[i] = now + CS.CRUMBLE_BACK_MS; }
    for (const [i, back] of Object.entries(this.broken)) {
      if (now < back) continue;
      const box = { x: (i % lv.w) * T, y: Math.floor(i / lv.w) * T, w: T, h: T };
      if (bodies.some(b => hit(b, box))) continue; // not on top of someone
      delete this.broken[i];
    }
    // crates fall, or ride on Lumo's head
    const W = this.worldNow();
    for (const c of this.crates) {
      if (c.by) { const p = this.pos[c.by]; c.x = Math.round(p.x + P.W / 2 - T / 2); c.y = Math.round(p.y - T - 2); c.vy = 0; continue; }
      // small steps, so a fast fall never skips through a thin ledge
      for (let left = dt; left > 1e-6; left -= 1 / 60) this.fall(c, Math.min(left, 1 / 60), W);
      if (c.y > lv.h * T + 64) Object.assign(c, { x: c.home.x, y: c.home.y, vy: 0 });
    }
    this.inkStep(now, dt);
    this.gloomStep(now, dt);
    this.itemStep(now);
    if (this.boss) this.bossStep(now, pressed);
    // flags
    lv.flags.forEach((f, k) => {
      if (this.flagsHit.includes(k)) return;
      for (const r of ROLES) {
        const p = this.pos[r];
        if (p && hit({ x: p.x, y: p.y, w: P.W, h: P.H }, { x: f.tx * T, y: f.ty * T, w: T, h: T })) {
          this.cp = k; this.flagsHit.push(k); this.ev({ k: 'flag', flag: k, role: r }); this.room.dirty = true; return;
        }
      }
    });
    // both in the door
    const inExit = r => { const p = this.pos[r], cx = p.x + P.W / 2, cy = p.y + P.H / 2; return lv.exits.some(i => cx >= (i % lv.w) * T && cx < (i % lv.w) * T + T && cy >= Math.floor(i / lv.w) * T - 8 && cy < Math.floor(i / lv.w) * T + T + 8); };
    if (ROLES.every(r => inExit(r))) {
      const ms = now - this.levelStart;
      const stars = starsFor(this.level, ms, this.deaths);
      this.times.push({ level: this.level, name: lv.name, ms, deaths: this.deaths, stars, at: now });
      this.phase = 'clear';
      this.nextAt = now + CLEAR_MS;
      this.ev({ k: 'clear', level: this.level, ms, stars, last: this.level + 1 >= CS.LEVELS.length });
      return true;
    }
    return false;
  }
  // the ink rises: slow and steady, but it hurries to stay within `lead` rows of whoever is lowest
  inkStep(now, dt) {
    const lv = this.lv;
    if (!lv.ink || now <= this.inkFrom) return;
    const low = Math.max(...ROLES.map(r => this.pos[r].y + P.H));
    const far = this.inkY - low > lv.ink.lead * T;
    this.inkY -= (far ? lv.ink.catchUp : lv.ink.speed) * dt;
  }
  // power-ups: whoever touches one gets it (one at a time: a new one replaces the old)
  itemStep(now) {
    for (const r of ROLES) {
      const p = this.pos[r];
      if (!p || !this.roles[r]) continue;
      if (this.buff[r] && this.buff[r].until && this.buff[r].until <= now) this.buff[r] = null;
      for (const it of this.items) {
        if (it.back > now || !hit({ x: p.x, y: p.y, w: P.W, h: P.H }, { x: it.tx * T + 4, y: it.ty * T + 4, w: T - 8, h: T - 8 })) continue;
        const spec = CS.POWERS[it.kind];
        it.back = now + CS.ITEM_BACK_MS;
        this.buff[r] = { kind: it.kind, until: spec.ms ? now + spec.ms : 0 };
        this.ev({ k: 'powerup', role: r, kind: it.kind, item: it.id, to: this.room.pub(this.roles[r]) });
        this.room.dirty = true;
      }
    }
  }
  // the bubble pops instead of you
  pop(role) {
    const pw = this.buff[role];
    if (this.phase !== 'play' || !pw || pw.kind !== 'bubble') return null;
    this.buff[role] = null;
    this.ev({ k: 'pop', role });
    return null;
  }
  // the Gloom creeps slowly, but hurries to stay within `lead` tiles of whoever is furthest back
  gloomStep(now, dt) {
    const ch = this.lv.chase;
    if (!ch || now <= this.gloomFrom) return;
    const back = Math.min(...ROLES.map(r => this.pos[r].x));
    this.gloomX += (back - this.gloomX > ch.lead * T ? ch.catchUp : ch.speed) * dt;
  }
  // the boss: an attack, then a rest. While it rests, every switch pressed at once strikes it.
  bossStep(now, pressed) {
    const B = this.lv.boss, bs = this.boss, age = now - bs.t0;
    const set = st => { bs.st = st; bs.t0 = now; if (st === 'attack') bs.seed++; this.ev({ k: 'boss', st, hp: bs.hp }); this.room.dirty = true; };
    const ph = B.phases[Math.min(bs.ph, B.phases.length - 1)];
    if (bs.st === 'intro' && age >= B.intro) set('attack');
    else if (bs.st === 'attack' && age >= ph.len) set('tired');
    else if (bs.st === 'tired') {
      if ((this.lv.plates.A || []).every(i => pressed.has(i))) {
        bs.hp--;
        this.ev({ k: 'bosshit', hp: bs.hp });
        if (B.resetCrates) for (const c of this.crates) Object.assign(c, { x: c.home.x, y: c.home.y, vy: 0, by: null });
        if (bs.hp <= 0) { set('down'); this.open.D = Infinity; } else set('hurt');
      } else if (age >= ph.tired) set('attack');
    } else if (bs.st === 'hurt' && age >= 1500) { bs.ph = bs.max - bs.hp; set('attack'); }
    // the tide is ink that comes and goes
    if (B.tide) this.inkY = CS.bossPlan(this.lv, bs, now).tide;
  }
  fall(c, dt, W) {
    c.vy = Math.min(P.MAXFALL, c.vy + P.G * dt);
    let ny = c.y + c.vy * dt;
    const tx0 = Math.floor((c.x + 1) / T), tx1 = Math.floor((c.x + T - 1) / T), ty = Math.floor((ny + T - 0.01) / T);
    let land = false;
    for (let tx = tx0; tx <= tx1; tx++) if (CS.solid(W, tx, ty) || (CS.oneWay(W, tx, ty) && c.y + T <= ty * T + 0.5)) land = true;
    if (land) ny = Math.min(ny, ty * T - T);
    for (const o of this.crates) if (o !== c && !o.by && c.x < o.x + T && c.x + T > o.x && ny + T > o.y && c.y + T <= o.y + 0.5) { land = true; ny = Math.min(ny, o.y - T); }
    c.y = ny;
    if (land) c.vy = 0;
  }
  finish() {
    this.phase = 'done';
    this.total = this.times.reduce((a, t) => a + t.ms, 0);
    this.doneAt = this.clock();
    this.full = this.startLevel === 0 && this.times.length === CS.LEVELS.length;
    this.lv = null;
    this.ev({ k: 'done', total: this.total });
    this.room.dirty = true;
  }
  // how far along: levels cleared, then who cleared their last one first
  progress() { return { cleared: this.times.length, at: this.times.length ? this.times[this.times.length - 1].at : this.runStart }; }

  // fast: positions, crates, gates, broken floor, ink (sent 10 times a second)
  positions() {
    const now = this.clock();
    if (!this.lv) return null;
    const out = { t: now, duo: this.k, p: {}, c: this.crates.map(c => [Math.round(c.x), Math.round(c.y), c.by]), o: {}, b: Object.keys(this.broken).map(Number), w: Object.keys(this.touched).map(Number), s: this.pressed || [] };
    for (const r of ROLES) { const p = this.pos[r]; if (p) out.p[r] = [Math.round(p.x), Math.round(p.y), Math.round(p.vx), Math.round(p.vy), p.f, p.c, p.g || 0]; }
    for (const [g, until] of Object.entries(this.open)) if (until > now) out.o[g] = 1;
    if (this.inkY != null) out.ink = Math.round(this.inkY);
    if (this.gloomX != null) out.gl = Math.round(this.gloomX);
    const gone = this.items.filter(it => it.back > now).map(it => it.id);
    if (gone.length) out.it = gone;
    for (const r of ROLES) if (this.buff[r]) (out.pw ||= {})[r] = [this.buff[r].kind, this.buff[r].until];
    if (this.boss) { const b = this.boss; out.bs = { hp: b.hp, max: b.max, st: b.st, t0: b.t0, ph: b.ph, seed: b.seed }; }
    if (this.phase === 'play') out.lt = now - this.levelStart;
    return out;
  }
}

// ---------------------------------------------------------------- the room
class CoopGame {
  constructor(id, hostId) {
    this.id = id; this.hostId = hostId; this.type = 'coop';
    this.players = {};
    this.seats = [];      // [{ lumo, fen }] the duos, in order
    this.phase = 'lobby';
    this.settings = { maxPlayers: MAX_PLAYERS, start: 0, limit: 0 };
    this.clock = () => Date.now();
    this.events = []; // spawns, pulls, pings, growth, deaths: each tagged with its duo
    this.runs = [];
    this.watch = {};
    this.runNo = 0;
    this.result = null;
  }
  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  name(id) { return (this.players[id] || {}).name || '?'; }
  seatOf(id) {
    for (let k = 0; k < this.seats.length; k++) for (const r of ROLES) if (this.seats[k][r] === id) return { duo: k, role: r };
    return null;
  }
  runOf(id) {
    for (const run of this.runs) { const role = run.roleOf(id); if (role) return { run, role }; }
    return null;
  }
  // in-race shortcuts the tests use: the first duo's run
  get run() { return this.runs[0]; }
  tidySeats() {
    // drop empty duos at the end, keep the rest in place so nobody's duo number jumps around
    while (this.seats.length && !this.seats[this.seats.length - 1].lumo && !this.seats[this.seats.length - 1].fen) this.seats.pop();
  }
  // the first free character: in a duo that's waiting for a partner first, then a new duo
  autoSeat(id) {
    if (this.seatOf(id)) return;
    let best = null;
    for (let k = 0; k < this.seats.length && !best; k++) {
      const s = this.seats[k];
      if ((s.lumo && !s.fen) || (!s.lumo && s.fen)) best = { k, r: s.lumo ? 'fen' : 'lumo' };
    }
    for (let k = 0; k < this.seats.length && !best; k++) for (const r of ROLES) if (!best && !this.seats[k][r]) best = { k, r };
    if (!best && this.seats.length < MAX_DUOS) { this.seats.push({ lumo: null, fen: null }); best = { k: this.seats.length - 1, r: 'lumo' }; }
    if (best) this.seats[best.k][best.r] = id;
  }

  join(id, name) {
    const p = this.players[id];
    if (p) {
      p.connected = true; if (name) p.name = name;
      const m = this.runOf(id);
      if (m && m.run.phase === 'play') m.run.respawn(m.role);
      return null;
    }
    if (Object.keys(this.players).length >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} max)`;
    this.players[id] = { id, name, connected: true };
    if (this.phase !== 'play') this.autoSeat(id);
    return null;
  }
  leave(id) { const p = this.players[id]; if (p) p.connected = false; }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    if (id === this.hostId) return "You can't remove yourself";
    delete this.players[id];
    for (const s of this.seats) for (const r of ROLES) if (s[r] === id) s[r] = null;
    this.tidySeats();
    // a duo that lost a player during a race stops there
    const m = this.runOf(id);
    if (m && m.run.phase !== 'done') { m.run.roles[m.role] = null; m.run.phase = 'done'; m.run.lv = null; m.run.quit = true; this.dirty = true; this.checkEnd(); }
    return null;
  }
  // a player takes a character in a duo, swaps, or steps back to watch
  setRole(id, role, duo) {
    if (this.phase === 'play') return 'Pick characters between races';
    if (!this.players[id]) return null;
    const mine = this.seatOf(id);
    if (role === 'watch') { if (mine) this.seats[mine.duo][mine.role] = null; this.tidySeats(); return null; }
    if (!ROLES.includes(role)) return null;
    let k = Math.floor(Number(duo));
    if (!(k >= 0)) k = mine ? mine.duo : 0;
    if (k >= MAX_DUOS) return null;
    while (this.seats.length <= k) this.seats.push({ lumo: null, fen: null });
    const other = this.seats[k][role];
    if (other === id) return null;
    if (other) {
      // swap places if I have a seat, otherwise it's taken
      if (!mine) return `${this.name(other)} is ${CS.ROLES[role].name} in duo ${k + 1}`;
      this.seats[mine.duo][mine.role] = other;
    } else if (mine) this.seats[mine.duo][mine.role] = null;
    this.seats[k][role] = id;
    this.tidySeats();
    return null;
  }
  // the host shuffles everyone into new duos
  shuffle() {
    if (this.phase === 'play') return 'Shuffle between races';
    const ids = Object.keys(this.players).filter(id => this.players[id].connected);
    for (let i = ids.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    this.seats = [];
    for (let i = 0; i + 1 < ids.length && this.seats.length < MAX_DUOS; i += 2) this.seats.push({ lumo: ids[i], fen: ids[i + 1] });
    return null;
  }
  setSettings({ start, limit } = {}) {
    if (this.phase === 'play') return 'Change the settings between races';
    const s = Math.floor(Number(start));
    if (s >= 0 && s < CS.LEVELS.length) this.settings.start = s;
    if (LIMITS.includes(Number(limit))) this.settings.limit = Number(limit);
    return null;
  }
  readyDuos() {
    return this.seats.map((s, k) => ({ s, k })).filter(({ s }) => ROLES.every(r => s[r] && this.players[s[r]] && this.players[s[r]].connected));
  }
  start() {
    const ready = this.readyDuos();
    if (!ready.length) return 'You need at least one duo: a Lumo and a Fen';
    this.runNo++;
    this.result = null;
    this.watch = {};
    this.runs = ready.map(({ s, k }) => new Run(this, k, s));
    this.phase = 'play';
    this.raceStart = this.clock();
    this.endsAt = this.settings.limit ? this.raceStart + this.settings.limit * 60000 : null;
    for (const r of this.runs) r.load(this.settings.start);
    return null;
  }
  // the host: end the race now (results), or go from the results back to the lobby
  toLobby() {
    if (this.phase === 'play') { this.finishRace(); return null; }
    this.phase = 'lobby'; this.result = null; this.runs = []; this.dirty = true;
    return null;
  }
  // a spectator (or a duo that's finished) picks whose race to watch
  setWatch(id, k) { const n = Math.floor(Number(k)); if (this.runs.some(r => r.k === n)) this.watch[id] = n; return null; }
  watchOf(id) {
    const m = this.runOf(id);
    if (m && m.run.phase !== 'done') return m.run.k;
    const w = this.runs.find(r => r.k === this.watch[id]);
    if (w) return w.k;
    const live = this.standings().find(s => !s.done) || this.standings()[0];
    return live ? live.k : null;
  }

  // ---- in-race messages, passed on to the player's own duo
  move(id, d) { const m = this.runOf(id); if (m && this.phase === 'play') m.run.move(m.role, d); }
  die(id) { const m = this.runOf(id); if (m && this.phase === 'play') m.run.die(m.role); return null; }
  pop(id) { const m = this.runOf(id); if (m && this.phase === 'play') m.run.pop(m.role); return null; }
  power(id) { const m = this.runOf(id); if (m && this.phase === 'play') m.run.power(m.role, id); return null; }
  respawnMe(id) { const m = this.runOf(id); if (m && this.phase === 'play') m.run.respawnMe(m.role); return null; }
  ping(id, kind) {
    const m = this.runOf(id);
    if (!m || this.phase !== 'play') return null;
    const say = { help: 'Help!', wait: 'Wait!', go: 'Go!', here: 'Over here!', nice: 'Nice!' }[kind] || null;
    m.run.ev({ k: 'ping', role: m.role, by: this.pub(id), say });
    return null;
  }

  tick() {
    if (this.phase !== 'play') { const d = this.dirty; this.dirty = false; return d; }
    let changed = false;
    for (const r of this.runs) if (r.tick()) changed = true;
    this.checkEnd();
    const d = this.dirty || changed; this.dirty = false;
    return d;
  }
  checkEnd() {
    if (this.phase !== 'play') return;
    if (this.runs.every(r => r.phase === 'done') || (this.endsAt && this.clock() >= this.endsAt)) this.finishRace();
  }
  // the race order: finished duos by time, then the rest by levels cleared, then who got there first
  standings() {
    const rows = this.runs.map(r => {
      const pr = r.progress();
      return { k: r.k, ids: { ...r.roles }, names: ROLES.map(x => (r.roles[x] ? this.name(r.roles[x]) : '—')), level: r.level, cleared: pr.cleared, at: pr.at,
        done: r.phase === 'done' && !r.quit, quit: !!r.quit, total: r.total, stars: r.times.reduce((a, t) => a + t.stars, 0), phase: r.phase, cp: r.cp ?? null };
    });
    rows.sort((a, b) => (b.done - a.done) || (a.done && b.done ? a.total - b.total : 0) || (b.cleared - a.cleared) || (a.at - b.at));
    rows.forEach((r, i) => { r.place = i + 1; });
    return rows;
  }
  finishRace() {
    const st = this.standings();
    const duos = this.runs.length;
    const standings = [];
    for (const row of st) {
      const run = this.runs.find(r => r.k === row.k);
      for (const role of ROLES) {
        const id = run.roles[role];
        if (!id || !this.players[id]) continue;
        const partner = run.roles[role === 'lumo' ? 'fen' : 'lumo'];
        standings.push({
          id, name: this.name(id), role, duo: row.k, place: row.place, partner: partner ? this.name(partner) : null,
          time: run.full ? run.total : null, fullLevels: run.full ? CS.LEVELS.length : null, cleared: run.times.length, stars: row.stars,
          levels: run.times.map(t => ({ i: t.level, key: CS.LEVELS[t.level].key, ms: t.ms, deaths: t.deaths, stars: t.stars })),
        });
      }
    }
    const top = st[0];
    const winners = top && top.cleared > 0 && (duos > 1 || top.done) ? standings.filter(s => s.duo === top.k).map(s => s.id) : [];
    this.result = {
      id: `${this.id}:${this.runNo}`, played: standings.some(s => s.cleared > 0) ? 1 : 0, duos: st.map(r => {
        const run = this.runs.find(x => x.k === r.k);
        return { ...r, ids: undefined, full: !!run.full, times: run.times.map(t => ({ level: t.level, name: t.name, ms: t.ms, deaths: t.deaths, stars: t.stars })) };
      }),
      standings, winners, start: this.settings.start,
    };
    for (const r of this.runs) { r.lv = null; if (r.phase !== 'done') r.phase = 'done'; }
    this.phase = 'final';
    this.dirty = true;
  }

  // ---- what the browsers get
  // the fast update for each duo's run, plus faint ghosts of the other duos on the same level
  snapshots() {
    const out = {}, byLevel = {};
    for (const r of this.runs) if (r.lv && r.phase !== 'done') {
      for (const role of ROLES) { const p = r.pos[role]; if (p) (byLevel[r.level] ||= []).push([Math.round(p.x), Math.round(p.y), role === 'lumo' ? 0 : 1, p.f, r.k]); }
    }
    for (const r of this.runs) {
      const s = r.positions();
      if (!s) continue;
      s.gh = (byLevel[r.level] || []).filter(g => g[4] !== r.k);
      if (this.endsAt) s.end = this.endsAt;
      out[r.k] = s;
    }
    return out;
  }
  viewFor(id) {
    const P_ = x => (x ? this.pub(x) : null), me = this.players[id];
    const seat = this.seatOf(id), mine = this.runOf(id);
    const k = this.phase === 'play' ? this.watchOf(id) : null;
    const run = k != null ? this.runs.find(r => r.k === k) : null;
    const own = !!(mine && run && mine.run === run);
    const phase = this.phase === 'play' ? (run ? run.phase : 'done') : this.phase;
    return {
      kind: 'coop', type: 'coop', id: this.id, phase, roomPhase: this.phase, isHost: id === this.hostId, serverTime: this.clock(),
      settings: this.settings, limits: LIMITS, maxDuos: MAX_DUOS,
      levels: CS.LEVELS.map((l, i) => ({ i, name: l.name, sub: l.sub, par: l.par, boss: !!l.boss })),
      players: Object.values(this.players).map(p => { const s = this.seatOf(p.id); return { id: P_(p.id), name: p.name, connected: p.connected, role: s ? s.role : null, duo: s ? s.duo : null }; }),
      seats: this.seats.map(s => ({ lumo: P_(s.lumo), fen: P_(s.fen) })),
      me: me ? { id: P_(id), name: me.name, role: own ? mine.role : null, seat: seat ? { duo: seat.duo, role: seat.role } : null, duo: mine ? mine.run.k : null } : null,
      // the run on screen: your own, or the one you're watching
      watching: run ? run.k : null, own,
      roles: run ? Object.fromEntries(ROLES.map(r => [r, P_(run.roles[r])])) : { lumo: null, fen: null },
      level: run && run.lv ? run.level : null, grown: run && run.grown ? run.grown : [], cp: run ? run.cp ?? null : null, flags: run && run.flagsHit ? run.flagsHit : [], runNo: this.runNo,
      times: run ? run.times : [], levelStart: run ? run.levelStart : null, runStart: this.raceStart || null, nextAt: run && run.phase === 'clear' ? run.nextAt : null,
      endsAt: this.phase === 'play' ? this.endsAt : null,
      race: this.phase === 'play' ? this.standings().map(r => ({ ...r, ids: undefined })) : null,
      result: this.phase === 'final' && this.result ? { ...this.result, standings: this.result.standings.map(st => ({ ...st, id: undefined, pub: this.pub(st.id) })), winners: this.result.winners.map(w => this.pub(w)) } : null,
    };
  }
}

module.exports = { CoopGame, Run, MAX_PLAYERS, MAX_DUOS, LIMITS, starsFor };
