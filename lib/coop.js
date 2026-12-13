// Better Together: a 2-player co-op platformer. One player is Lumo (carries crates, pulls Fen across),
// the other is Fen (grows vines, bridges and bouncy flowers). Anyone else in the room watches.
// Each browser moves its own character (public/coop-shared.js step()) and reports where it is; the server
// runs the world from those positions: crates, switches, gates, crumbly floors, ink, flags and the exit.
const crypto = require('crypto');
const CS = require('../public/coop-shared.js');
const { T, P } = CS;

const MAX_PLAYERS = 12;
const CLEAR_MS = 5000;
const ROLES = ['lumo', 'fen'];
const fin = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : null);

class CoopGame {
  constructor(id, hostId) {
    this.id = id; this.hostId = hostId; this.type = 'coop';
    this.players = {};
    this.roles = { lumo: null, fen: null };
    this.phase = 'lobby';
    this.settings = { maxPlayers: MAX_PLAYERS, start: 0 };
    this.clock = () => Date.now();
    this.events = []; // sent to the room as they happen: spawns, pulls, pings, growth, deaths
    this.runNo = 0;
    this.result = null;
    this.best = null;
  }
  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  roleOf(id) { return ROLES.find(r => this.roles[r] === id) || null; }
  name(id) { return (this.players[id] || {}).name || '?'; }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; if (this.lv && this.roleOf(id)) this.respawn(this.roleOf(id)); return null; }
    if (Object.keys(this.players).length >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} max)`;
    this.players[id] = { id, name, connected: true };
    // the first two people take the two characters
    if (this.phase === 'lobby') for (const r of ROLES) if (!this.roles[r]) { this.roles[r] = id; break; }
    return null;
  }
  leave(id) { const p = this.players[id]; if (p) p.connected = false; }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    if (id === this.hostId) return "You can't remove yourself";
    delete this.players[id];
    for (const r of ROLES) if (this.roles[r] === id) this.roles[r] = null;
    if (this.phase !== 'lobby' && this.phase !== 'final' && !this.roles.lumo + !this.roles.fen) this.toLobby();
    return null;
  }
  // a player takes a character, swaps, or steps back to watch
  setRole(id, role) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Pick characters between games';
    if (!this.players[id]) return null;
    const mine = this.roleOf(id);
    if (role === 'watch') { if (mine) this.roles[mine] = null; return null; }
    if (!ROLES.includes(role)) return null;
    const other = this.roles[role];
    if (other && other !== id) {
      // swap if I already have the other character, otherwise it's taken
      if (!mine) return `${this.name(other)} is ${CS.ROLES[role].name}`;
      this.roles[mine] = other;
    } else if (mine) this.roles[mine] = null;
    this.roles[role] = id;
    return null;
  }
  setSettings({ start } = {}) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Change the settings between games';
    const s = Math.floor(Number(start));
    if (s >= 0 && s < CS.LEVELS.length) this.settings.start = s;
    return null;
  }
  start() {
    if (!this.roles.lumo || !this.roles.fen) return 'You need two players: one Lumo and one Fen';
    for (const r of ROLES) if (!this.players[this.roles[r]] || !this.players[this.roles[r]].connected) return `${CS.ROLES[r].name}'s player isn't connected`;
    this.runNo++;
    this.startLevel = this.settings.start;
    this.times = [];
    this.runStart = this.clock();
    this.result = null;
    this.load(this.settings.start);
    return null;
  }
  toLobby() { this.phase = 'lobby'; this.lv = null; this.result = null; this.dirty = true; return null; }

  // ---------------------------------------------------------------- a level
  load(i) {
    const lv = this.lv = CS.parse(i);
    this.level = i;
    this.phase = 'play';
    this.levelStart = this.lastTick = this.clock();
    this.crates = lv.crates.map((c, k) => ({ k, x: c.x, y: c.y, vy: 0, home: { ...c }, by: null }));
    this.grown = [];
    this.open = {};      // gate letter -> open until (ms)
    this.broken = {};    // cell -> { at: when it went, back: when it returns } ; touched: cell -> when stepped on
    this.touched = {};
    this.cp = null;      // checkpoint flag index
    this.cpAt = null;
    this.pos = this.pos || {};
    this.yankReady = 0;
    this.deaths = 0;
    this.inkY = lv.ink ? lv.h * T + 40 : null;
    this.inkFrom = this.levelStart + (lv.ink ? lv.ink.delay : 0);
    for (const r of ROLES) this.respawn(r, true);
    this.dirty = true;
  }
  spawnFor(role) {
    const f = this.cp != null ? this.lv.flags[this.cp] : null;
    return CS.spawnPos(this.lv, role, f);
  }
  respawn(role, quiet) {
    const s = this.spawnFor(role), n = ((this.pos[role] || {}).n || 0) + 1;
    this.pos[role] = { x: s.x, y: s.y, vx: 0, vy: 0, f: 1, c: 0, n, at: this.clock() };
    const id = this.roles[role];
    if (id) this.events.push({ k: 'spawn', to: this.pub(id), x: s.x, y: s.y, n, quiet: !!quiet });
    // a carried crate is dropped where it is
    for (const c of this.crates || []) if (c.by === role) c.by = null;
  }
  // the browser's report of where its character is
  move(id, d) {
    const role = this.roleOf(id);
    if (!role || this.phase !== 'play' || !d || typeof d !== 'object') return;
    const lv = this.lv, x = fin(d.x, -T, lv.w * T), y = fin(d.y, -T * 20, lv.h * T + 400);
    if (x == null || y == null) return;
    const p = this.pos[role];
    // ignore reports from before the last respawn (still in flight)
    if ((Number(d.n) || 0) < p.n) return;
    Object.assign(p, { x, y, vx: fin(d.vx, -1500, 1500) || 0, vy: fin(d.vy, -1500, 1500) || 0, f: d.f < 0 ? -1 : 1, c: d.c ? 1 : 0, g: d.g ? 1 : 0, at: this.clock() });
  }
  die(id) {
    const role = this.roleOf(id);
    if (!role || this.phase !== 'play') return null;
    const now = this.clock();
    this.lastDeath ||= {};
    if (now - (this.lastDeath[role] || 0) < 600) return null; // one death at a time
    this.lastDeath[role] = now;
    this.deaths++;
    this.events.push({ k: 'die', role });
    if (this.lv.ink) {
      // the ink level: both go back to the flag, and the ink drops back below it
      for (const r of ROLES) this.respawn(r);
      this.resetInk();
      for (const c of this.crates) Object.assign(c, { x: c.home.x, y: c.home.y, vy: 0, by: null });
    } else this.respawn(role);
    return null;
  }
  resetInk() {
    const f = this.cp != null ? this.lv.flags[this.cp] : this.lv.spawns.lumo;
    this.inkY = Math.min(this.lv.h * T + 40, (f.ty + 1) * T + this.lv.ink.reset * T);
    this.inkFrom = this.clock() + 2500;
  }
  respawnMe(id) { const r = this.roleOf(id); if (r && this.phase === 'play') { this.respawn(r); this.events.push({ k: 'reset', role: r }); } return null; }
  ping(id, kind) {
    const role = this.roleOf(id);
    const say = { help: 'Help!', wait: 'Wait!', go: 'Go!', here: 'Over here!', nice: 'Nice!' }[kind] || null;
    this.events.push({ k: 'ping', role, by: this.pub(id), say, x: role ? this.pos[role]?.x : null, y: role ? this.pos[role]?.y : null });
    return null;
  }

  // ---------------------------------------------------------------- powers
  power(id) {
    const role = this.roleOf(id);
    if (!role || this.phase !== 'play') return null;
    const me = this.pos[role], cx = me.x + P.W / 2, cy = me.y + P.H / 2;
    const dist = (x, y) => Math.hypot(x - cx, y - cy);
    if (role === 'fen') {
      const s = this.lv.seeds.filter(s => !this.grown.includes(s.id)).map(s => ({ s, d: dist((s.tx + 0.5) * T, (s.ty + 0.5) * T) })).sort((a, b) => a.d - b.d)[0];
      if (!s || s.d > T * 1.8) { this.events.push({ k: 'fizzle', role }); return null; }
      this.grown.push(s.s.id);
      this.events.push({ k: 'grow', seed: s.s.id, kind: s.s.kind });
      this.dirty = true;
      return null;
    }
    // Lumo: put down what's carried, else pick up a crate, else pull Fen over
    const held = this.crates.find(c => c.by === 'lumo');
    if (held) {
      const W = this.worldNow();
      const tx = Math.floor((cx + me.f * T * 0.9) / T), ty = Math.floor((me.y + P.H - 1) / T);
      const free = !CS.solid(W, tx, ty);
      held.x = free ? tx * T : Math.round(cx - T / 2);
      held.y = free ? (ty + 1) * T - T : me.y - T;
      held.vy = 0; held.by = null;
      this.events.push({ k: 'drop', crate: held.k });
      return null;
    }
    const c = this.crates.map(c => ({ c, d: dist(c.x + T / 2, c.y + T / 2) })).sort((a, b) => a.d - b.d)[0];
    if (c && c.d < T * 1.5) { c.c.by = 'lumo'; this.events.push({ k: 'lift', crate: c.c.k }); return null; }
    const fen = this.pos.fen, now = this.clock();
    if (this.roles.fen && Math.hypot(fen.x - me.x, fen.y - me.y) < P.YANK_RANGE && now >= this.yankReady) {
      if (CS.gateBetween(this.worldNow(), fen.x + P.W / 2, fen.y + P.H / 2, cx, cy)) { this.events.push({ k: 'fizzle', role, why: 'gate' }); return null; }
      this.yankReady = now + 1200;
      this.events.push({ k: 'yank', to: this.pub(this.roles.fen), x: me.x, y: me.y - 6, from: 'lumo' });
      return null;
    }
    this.events.push({ k: 'fizzle', role });
    return null;
  }

  // ---------------------------------------------------------------- the world
  worldNow() {
    const now = this.clock();
    const open = {};
    for (const [g, until] of Object.entries(this.open)) if (until > now) open[g] = true;
    return CS.world(this.lv, { open, broken: Object.keys(this.broken).map(Number), grown: this.grown });
  }
  bodies() {
    const out = [];
    for (const r of ROLES) if (this.roles[r] && this.pos[r]) out.push({ x: this.pos[r].x, y: this.pos[r].y, w: P.W, h: P.H, role: r });
    for (const c of this.crates) out.push({ x: c.x, y: c.y, w: T, h: T, crate: c.k });
    return out;
  }
  tick() {
    if (this.phase === 'clear') {
      if (this.clock() >= this.nextAt) {
        if (this.level + 1 < CS.LEVELS.length) this.load(this.level + 1);
        else this.finish();
        return true;
      }
      return false;
    }
    if (this.phase !== 'play') { const d = this.dirty; this.dirty = false; return d; }
    const now = this.clock(), lv = this.lv;
    const dt = Math.min(0.2, (now - (this.lastTick || now)) / 1000);
    this.lastTick = now;
    const bodies = this.bodies();
    // switches and gates
    const pressed = new Set();
    for (const [g, cells] of Object.entries(lv.plates)) {
      const all = cells.every(i => {
        const r = { x: (i % lv.w) * T + 2, y: Math.floor(i / lv.w) * T + T - 10, w: T - 4, h: 12 };
        return bodies.some(b => b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y);
      });
      for (const i of cells) if (cells.length && bodies.some(b => { const r = { x: (i % lv.w) * T + 2, y: Math.floor(i / lv.w) * T + T - 10, w: T - 4, h: 12 }; return b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y; })) pressed.add(i);
      if (all) this.open[g] = now + CS.GATE_DELAY;
      // a gate never shuts on someone standing in it
      else if (this.open[g] > now || this.open[g] === undefined) {
        const inGate = (lv.gates[g] || []).some(i => bodies.some(b => { const x = (i % lv.w) * T, y = Math.floor(i / lv.w) * T; return b.x < x + T && b.x + b.w > x && b.y < y + T && b.y + b.h > y; }));
        if (inGate && this.open[g] > now) this.open[g] = Math.max(this.open[g], now + 300);
      }
    }
    this.pressed = [...pressed];
    // crumbly floor: drops a moment after someone stands on it, and comes back later
    for (const r of ROLES) {
      const p = this.pos[r];
      if (!p || !this.roles[r]) continue;
      const feet = p.y + P.H, ty = Math.floor((feet + 2) / T);
      if (Math.abs(feet - ty * T) > 3) continue;
      for (let tx = Math.floor(p.x / T); tx <= Math.floor((p.x + P.W - 0.01) / T); tx++) {
        const i = ty * lv.w + tx;
        if (lv.cells[i] === '~' && !this.broken[i] && !this.touched[i]) this.touched[i] = now;
      }
    }
    for (const [i, at] of Object.entries(this.touched)) if (now - at >= CS.CRUMBLE_MS) { delete this.touched[i]; this.broken[i] = now + CS.CRUMBLE_BACK_MS; }
    for (const [i, back] of Object.entries(this.broken)) {
      if (now < back) continue;
      const x = (i % lv.w) * T, y = Math.floor(i / lv.w) * T;
      if (bodies.some(b => b.x < x + T && b.x + b.w > x && b.y < y + T && b.y + b.h > y)) continue; // not on top of someone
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
    // flags
    lv.flags.forEach((f, k) => {
      if (this.cp != null && k <= this.cp) return;
      for (const r of ROLES) {
        const p = this.pos[r];
        if (p && this.roles[r] && p.x < f.tx * T + T && p.x + P.W > f.tx * T && p.y < f.ty * T + T && p.y + P.H > f.ty * T) {
          this.cp = k; this.events.push({ k: 'flag', flag: k, role: r }); this.dirty = true; return;
        }
      }
    });
    // both in the door
    const inExit = r => { const p = this.pos[r], cx = p.x + P.W / 2, cy = p.y + P.H / 2; return lv.exits.some(i => cx >= (i % lv.w) * T && cx < (i % lv.w) * T + T && cy >= Math.floor(i / lv.w) * T - 8 && cy < Math.floor(i / lv.w) * T + T + 8); };
    if (ROLES.every(r => this.roles[r] && inExit(r))) {
      const ms = now - this.levelStart;
      this.times.push({ level: this.level, name: lv.name, ms, deaths: this.deaths });
      this.phase = 'clear';
      this.nextAt = now + CLEAR_MS;
      this.events.push({ k: 'clear', level: this.level, ms });
      return true;
    }
    const d = this.dirty; this.dirty = false;
    return d;
  }
  // the ink rises
  inkStep(now, dt) {
    const lv = this.lv;
    if (!lv.ink || now <= this.inkFrom) return;
    // slow and steady, but it hurries to stay within `lead` rows of whoever is lowest
    const low = Math.max(...ROLES.filter(r => this.roles[r] && this.pos[r]).map(r => this.pos[r].y + P.H));
    const far = this.inkY - low > lv.ink.lead * T;
    this.inkY -= (far ? lv.ink.catchUp : lv.ink.speed) * dt;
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
    const total = this.times.reduce((a, t) => a + t.ms, 0);
    const full = this.startLevel === 0 && this.times.length === CS.LEVELS.length;
    const ids = ROLES.map(r => this.roles[r]).filter(Boolean);
    this.phase = 'final';
    this.result = {
      id: `${this.id}:${this.runNo}`, played: full ? 1 : 0, total, times: this.times, full,
      standings: ids.map(id => ({ id, name: this.name(id), place: 1, time: full ? total : null, role: this.roleOf(id), partner: this.name(ids.find(x => x !== id)) })),
      winners: full ? ids : [],
    };
    if (!this.best || total < this.best) this.best = full ? total : this.best;
    this.lv = null;
    this.dirty = true;
  }

  // ---------------------------------------------------------------- what the browsers get
  // fast: positions, crates, gates, broken floor, ink (sent 10 times a second)
  positions() {
    const now = this.clock(), out = { t: now, p: {}, c: this.crates.map(c => [Math.round(c.x), Math.round(c.y), c.by]), o: {}, b: Object.keys(this.broken).map(Number), w: Object.keys(this.touched).map(Number), s: this.pressed || [] };
    for (const r of ROLES) { const p = this.pos[r]; if (p && this.roles[r]) out.p[r] = [Math.round(p.x), Math.round(p.y), Math.round(p.vx), Math.round(p.vy), p.f, p.c, p.g || 0]; }
    for (const [g, until] of Object.entries(this.open)) if (until > now) out.o[g] = 1;
    if (this.inkY != null) out.ink = Math.round(this.inkY);
    if (this.phase === 'play') out.lt = now - this.levelStart;
    return out;
  }
  viewFor(id) {
    const P_ = x => this.pub(x), me = this.players[id];
    return {
      kind: 'coop', type: 'coop', id: this.id, phase: this.phase, isHost: id === this.hostId, serverTime: this.clock(),
      settings: this.settings, levels: CS.LEVELS.map((l, i) => ({ i, name: l.name, sub: l.sub })),
      players: Object.values(this.players).map(p => ({ id: P_(p.id), name: p.name, connected: p.connected, role: this.roleOf(p.id) })),
      me: me ? { id: P_(id), name: me.name, role: this.roleOf(id) } : null,
      roles: Object.fromEntries(ROLES.map(r => [r, this.roles[r] ? P_(this.roles[r]) : null])),
      level: this.lv ? this.level : null, grown: this.grown || [], cp: this.cp ?? null, runNo: this.runNo,
      times: this.times || [], levelStart: this.levelStart || null, runStart: this.runStart || null, nextAt: this.phase === 'clear' ? this.nextAt : null,
      result: this.phase === 'final' ? this.result : null, best: this.best,
    };
  }
}

module.exports = { CoopGame, MAX_PLAYERS };
