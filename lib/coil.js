// Coil Clash: a snake arena for up to 30 players (and bots). Everyone steers a coil of casino chips around a round
// arena, eats glowing pellets to grow, and can spend length to boost. Run your head into another coil and you
// burst into pellets; make others run into you to take them out. A match lasts a few minutes: you respawn after a
// crash, and the biggest length anyone reached decides the standings.
// The server runs everything; browsers send only where they're steering and whether they're boosting.
const crypto = require('crypto');
const { installBots } = require('./botkit');

const MAX_PLAYERS = 30;
const SEG = 10;                 // distance between segments
const START_LEN = 20;           // segments a coil starts with
const SPEED = 150, BOOST = 290; // units a second
const TURN = 4.2;               // radians a second
const BOOST_COST = 6;           // segments a second
const MIN_BOOST = 15;
const RESPAWN_MS = 3000;
const LENGTHS = [3, 5, 8];      // match lengths in minutes
const COLORS = ['#ff5a5f', '#ffd23f', '#3ec1d3', '#7bd35a', '#b06cff', '#ff8a3c', '#ff7ab6', '#4c8dff', '#2ee6a6', '#f2f2f2', '#e9b44c', '#ff4fa3', '#9be15d', '#00c2ff', '#c58bff'];
const rnd = (a, b) => a + Math.random() * (b - a);
const width = len => 16 + Math.sqrt(len) * 1.6;
const CELL = 80;

class CoilGame {
  constructor(id, hostId) {
    this.id = id; this.hostId = hostId; this.type = 'coil';
    this.players = {};
    this.phase = 'lobby';
    this.settings = { maxPlayers: MAX_PLAYERS, minutes: 5 };
    this.clock = () => Date.now();
    this.snakes = {};
    this.food = new Map(); // id -> { id, x, y, v, c }
    this.foodSeq = 0;
    this.events = [];      // kills and deaths, for the feed
    this.result = null;
    this.matchNo = 0;
    this.colorSeq = 0;
  }
  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  name(id) { return (this.players[id] || {}).name || '?'; }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    if (Object.keys(this.players).length >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} max)`;
    this.players[id] = { id, name, connected: true, color: COLORS[this.colorSeq++ % COLORS.length], best: 0, kills: 0, deaths: 0 };
    if (this.phase === 'play') this.spawn(id);
    return null;
  }
  leave(id) { const p = this.players[id]; if (p) p.connected = false; }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    if (id === this.hostId) return "You can't remove yourself";
    delete this.players[id]; delete this.snakes[id];
    return null;
  }
  setSettings({ minutes } = {}) {
    if (this.phase === 'play') return 'Change the settings between matches';
    if (LENGTHS.includes(Number(minutes))) this.settings.minutes = Number(minutes);
    return null;
  }
  start() {
    const n = Object.keys(this.players).length;
    if (n < 1) return 'Nobody to play';
    this.matchNo++;
    this.result = null;
    this.R = Math.max(1400, Math.min(2600, 1300 + 45 * n));
    this.food = new Map();
    this.snakes = {};
    for (const p of Object.values(this.players)) Object.assign(p, { best: START_LEN, kills: 0, deaths: 0 });
    this.foodTarget = 300 + 25 * n;
    while (this.food.size < this.foodTarget) this.addFood();
    for (const id of Object.keys(this.players)) this.spawn(id);
    this.phase = 'play';
    this.startAt = this.lastTick = this.clock();
    this.endsAt = this.startAt + this.settings.minutes * 60000;
    this.dirty = true;
    return null;
  }
  toLobby() { if (this.phase === 'play') this.finish(); else { this.phase = 'lobby'; this.result = null; } this.dirty = true; return null; }

  // ---- the arena
  addFood(x, y, v = 1, c) {
    if (x == null) { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * (this.R - 40); x = Math.cos(a) * r; y = Math.sin(a) * r; }
    const id = ++this.foodSeq;
    this.food.set(id, { id, x: Math.round(x), y: Math.round(y), v, c: c || Math.floor(Math.random() * COLORS.length) });
  }
  // a spot away from everyone's coils
  safeSpot() {
    let best = null, bestD = -1;
    for (let k = 0; k < 20; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * (this.R - 300);
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      let d = 1e9;
      for (const s of Object.values(this.snakes)) if (s.alive) for (let i = 0; i < s.pts.length; i += 4) d = Math.min(d, Math.hypot(s.pts[i].x - x, s.pts[i].y - y));
      if (d > 400) return { x, y };
      if (d > bestD) { bestD = d; best = { x, y }; }
    }
    return best;
  }
  spawn(id) {
    const p = this.players[id];
    if (!p) return;
    const at = this.safeSpot(), a = Math.atan2(-at.y, -at.x) + rnd(-0.8, 0.8); // facing roughly inwards
    const pts = [];
    for (let i = 0; i < START_LEN; i++) pts.push({ x: at.x - Math.cos(a) * SEG * i, y: at.y - Math.sin(a) * SEG * i });
    this.snakes[id] = { id, alive: true, a, want: a, boost: false, len: START_LEN, pts, born: this.clock(), dropAcc: 0 };
  }
  // the browser's steering: an angle and whether boost is held
  steer(id, d) {
    const s = this.snakes[id];
    if (!s || !d || typeof d !== 'object') return;
    const a = Number(d.a);
    if (Number.isFinite(a)) s.want = a;
    s.boost = !!d.b;
  }

  tick() {
    if (this.phase !== 'play') { const d = this.dirty; this.dirty = false; return d; }
    const now = this.clock();
    const dt = Math.min(0.1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (now >= this.endsAt) { this.finish(); return true; }
    const live = Object.values(this.snakes).filter(s => s.alive);
    // move
    for (const s of live) {
      let diff = ((s.want - s.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      const turn = TURN * (1 - Math.min(0.45, s.len / 1600)) * dt;
      s.a += Math.max(-turn, Math.min(turn, diff));
      const boosting = s.boost && s.len > MIN_BOOST;
      s.boosting = boosting;
      const sp = (boosting ? BOOST : SPEED) * dt;
      const h = s.pts[0];
      const nh = { x: h.x + Math.cos(s.a) * sp, y: h.y + Math.sin(s.a) * sp };
      // the body follows the head at a fixed spacing
      s.pts[0] = nh;
      for (let i = 1; i < s.pts.length; i++) {
        const a = s.pts[i - 1], b = s.pts[i], dx = b.x - a.x, dy = b.y - a.y, dd = Math.hypot(dx, dy) || 1;
        if (dd > SEG) { b.x = a.x + dx / dd * SEG; b.y = a.y + dy / dd * SEG; }
      }
      if (boosting) {
        s.len -= BOOST_COST * dt;
        s.dropAcc += BOOST_COST * dt;
        if (s.dropAcc >= 1.6) { s.dropAcc -= 1.6; const t = s.pts[s.pts.length - 1]; this.addFood(t.x + rnd(-6, 6), t.y + rnd(-6, 6), 1, this.colorIdx(s.id)); }
      }
      // grow or shrink the body to match the length
      const want = Math.max(4, Math.round(s.len));
      while (s.pts.length < want) { const t = s.pts[s.pts.length - 1]; s.pts.push({ x: t.x, y: t.y }); }
      while (s.pts.length > want) s.pts.pop();
    }
    // a grid of body segments for collisions, and of food for eating
    const grid = new Map(), key = (x, y) => Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
    for (const s of live) {
      const w = width(s.len) / 2;
      for (let i = 0; i < s.pts.length; i++) { const p = s.pts[i], k = key(p.x, p.y); let c = grid.get(k); if (!c) grid.set(k, c = []); c.push({ s, i, x: p.x, y: p.y, w }); }
    }
    this.grid = grid;
    const dead = [];
    for (const s of live) {
      const h = s.pts[0], hw = width(s.len) / 2;
      if (Math.hypot(h.x, h.y) > this.R - hw) { dead.push({ s, by: null }); continue; }
      const cx = Math.floor(h.x / CELL), cy = Math.floor(h.y / CELL);
      let hitBy = undefined;
      for (let gx = cx - 1; gx <= cx + 1 && hitBy === undefined; gx++) for (let gy = cy - 1; gy <= cy + 1 && hitBy === undefined; gy++) {
        for (const q of grid.get(gx + ',' + gy) || []) {
          if (q.s === s) continue;
          if (Math.hypot(q.x - h.x, q.y - h.y) < q.w + hw * 0.7) { hitBy = q.s.id; break; }
        }
      }
      if (hitBy !== undefined) dead.push({ s, by: hitBy });
    }
    for (const { s, by } of dead) this.kill(s, by);
    // eat
    const fgrid = new Map();
    for (const f of this.food.values()) { const k = key(f.x, f.y); let c = fgrid.get(k); if (!c) fgrid.set(k, c = []); c.push(f); }
    for (const s of live) {
      if (!s.alive) continue;
      const h = s.pts[0], reach = width(s.len) / 2 + 14;
      const cx = Math.floor(h.x / CELL), cy = Math.floor(h.y / CELL);
      for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const f of fgrid.get(gx + ',' + gy) || []) {
          if (!this.food.has(f.id) || Math.hypot(f.x - h.x, f.y - h.y) > reach) continue;
          this.food.delete(f.id);
          s.len += f.v;
          const p = this.players[s.id];
          if (p) p.best = Math.max(p.best, Math.floor(s.len));
        }
      }
    }
    // more food, and respawns
    let add = 0;
    while (this.food.size < this.foodTarget && add++ < 20) this.addFood();
    for (const s of Object.values(this.snakes)) if (!s.alive && now >= s.respawnAt && this.players[s.id]) this.spawn(s.id);
    const d = this.dirty; this.dirty = false;
    return d;
  }
  colorIdx(id) { const p = this.players[id]; return p ? Math.max(0, COLORS.indexOf(p.color)) : 0; }
  // a crash: the coil bursts into pellets along its body
  kill(s, by) {
    if (!s.alive) return;
    s.alive = false;
    s.respawnAt = this.clock() + RESPAWN_MS;
    const per = Math.max(1, Math.min(6, (s.len * 0.8) / Math.max(1, s.pts.length / 2)));
    for (let i = 0; i < s.pts.length; i += 2) this.addFood(s.pts[i].x + rnd(-8, 8), s.pts[i].y + rnd(-8, 8), per, this.colorIdx(s.id));
    const p = this.players[s.id];
    if (p) p.deaths++;
    if (by && this.players[by]) this.players[by].kills++;
    this.events.push({ k: 'crash', who: this.pub(s.id), name: this.name(s.id), by: by ? this.pub(by) : null, byName: by ? this.name(by) : null, len: Math.floor(s.len), x: Math.round(s.pts[0].x), y: Math.round(s.pts[0].y) });
    s.diedLen = Math.floor(s.len);
    s.killer = by;
    this.dirty = true;
  }
  board() {
    return Object.values(this.players).map(p => {
      const s = this.snakes[p.id];
      return { id: p.id, name: p.name, len: s && s.alive ? Math.floor(s.len) : 0, best: p.best, kills: p.kills, alive: !!(s && s.alive) };
    }).sort((a, b) => b.len - a.len || b.best - a.best);
  }
  finish() {
    const rows = Object.values(this.players).map(p => ({ id: p.id, name: p.name, score: p.best, kills: p.kills, deaths: p.deaths }))
      .sort((a, b) => b.score - a.score || b.kills - a.kills);
    rows.forEach((r, i) => { r.place = i + 1; });
    this.result = { id: `${this.id}:${this.matchNo}`, played: 1, standings: rows, winners: rows.length ? [rows[0].id] : [] };
    this.phase = 'final';
    this.dirty = true;
  }

  // ---- what each browser gets, ten times a second: coils and food near its view, every head for the map
  snapshotFor(id, viewW = 1500, viewH = 1100) {
    const me = this.snakes[id];
    let cx = 0, cy = 0;
    if (me) { const h = me.alive ? me.pts[0] : me.pts[0]; cx = h.x; cy = h.y; }
    const zoom = me ? Math.max(0.55, 1.15 - me.len / 900) : 0.6;
    const hw = viewW / 2 / zoom + 150, hh = viewH / 2 / zoom + 150;
    const near = (x, y) => Math.abs(x - cx) < hw && Math.abs(y - cy) < hh;
    const coils = [];
    for (const s of Object.values(this.snakes)) {
      if (!s.alive) continue;
      // send only the stretch of body that's on screen (every other segment; the browser fills in)
      const pts = [];
      let any = false;
      for (let i = 0; i < s.pts.length; i += 2) { const p = s.pts[i]; pts.push(Math.round(p.x), Math.round(p.y)); if (!any && near(p.x, p.y)) any = true; }
      if (!any) continue;
      coils.push({ id: this.pub(s.id), c: this.colorIdx(s.id), n: this.name(s.id), l: Math.floor(s.len), b: s.boosting ? 1 : 0, a: Math.round(s.a * 100) / 100, p: pts });
    }
    const food = [];
    for (const f of this.food.values()) if (near(f.x, f.y)) food.push(f.id, f.x, f.y, f.v > 1 ? Math.round(f.v) : 1, f.c);
    const heads = Object.values(this.snakes).filter(s => s.alive).map(s => [Math.round(s.pts[0].x), Math.round(s.pts[0].y), s.id === id ? 1 : 0]);
    return { t: this.clock(), me: me ? { alive: me.alive, l: Math.floor(me.len), x: Math.round(cx), y: Math.round(cy), at: me.alive ? null : me.respawnAt, by: me.killer ? this.name(me.killer) : null, dl: me.diedLen || 0 } : null, coils, food, heads };
  }
  viewFor(id) {
    const me = this.players[id];
    return {
      kind: 'coil', type: 'coil', id: this.id, phase: this.phase, isHost: id === this.hostId, serverTime: this.clock(),
      settings: this.settings, lengths: LENGTHS, R: this.R || 1600, endsAt: this.phase === 'play' ? this.endsAt : null, matchNo: this.matchNo,
      players: Object.values(this.players).map(p => ({ id: this.pub(p.id), name: p.name, connected: p.connected, bot: !!p.bot, color: p.color })),
      me: me ? { id: this.pub(id), name: me.name, color: me.color } : null,
      board: this.phase === 'play' ? this.board().slice(0, 10).map(r => ({ ...r, id: this.pub(r.id) })) : null,
      myRank: this.phase === 'play' ? this.board().findIndex(r => r.id === id) + 1 : null,
      result: this.phase === 'final' && this.result ? { ...this.result, standings: this.result.standings.map(s => ({ ...s, id: this.pub(s.id) })), winners: this.result.winners.map(w => this.pub(w)) } : null,
    };
  }
}

// ---- bots: head for food, steer away from coils and the edge, and sometimes boost after smaller coils
function coilBrain(b) {
  if (this.phase !== 'play') return false;
  const s = this.snakes[b.id];
  if (!s || !s.alive) return false;
  const m = b.bot, now = this.clock();
  if (now < (m.next || 0)) return false;
  m.next = now + 120 + (1 - m.skill) * 180;
  const h = s.pts[0];
  // the best of a fan of directions: food ahead is good, coils and the edge are bad
  let bestA = s.a, bestScore = -1e9;
  const look = 140 + m.skill * 120, grid = this.grid || new Map();
  const near = [];
  for (const f of this.food.values()) { const dx = f.x - h.x, dy = f.y - h.y; if (Math.abs(dx) < 420 && Math.abs(dy) < 420) near.push({ d: Math.hypot(dx, dy), fa: Math.atan2(dy, dx), v: f.v }); }
  const blocked = (x, y) => {
    for (const q of grid.get(Math.floor(x / CELL) + ',' + Math.floor(y / CELL)) || []) if ((q.s !== s || q.i > 12) && Math.abs(q.x - x) < 40 && Math.abs(q.y - y) < 40) return true;
    return false;
  };
  for (let k = -6; k <= 6; k++) {
    const a = s.a + k * 0.32;
    let score = -Math.abs(k) * 0.4;
    for (const step of [0.4, 0.75, 1]) {
      const x = h.x + Math.cos(a) * look * step, y = h.y + Math.sin(a) * look * step;
      if (Math.hypot(x, y) > this.R - 60) score -= 60 / step;
      if (blocked(x, y)) score -= 40 / step * (0.6 + m.skill);
    }
    // food in that direction
    let food = 0;
    for (const f of near) { const off = Math.abs(((f.fa - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI); if (off < 0.35) food += f.v * 60 / (f.d + 40); }
    score += food * (0.5 + m.skill);
    if (score > bestScore) { bestScore = score; bestA = a; }
  }
  s.want = bestA + (Math.random() - 0.5) * (1 - m.skill) * 0.6;
  s.boost = m.skill > 0.6 && s.len > 40 && Math.random() < 0.08 * m.skill;
  return false;
}
installBots(CoilGame, coilBrain);
// bots can be added between matches; they join the arena straight away when one is on
CoilGame.prototype.botsEditable = function () { return this.phase !== 'play'; };

module.exports = { CoilGame, MAX_PLAYERS, COLORS, LENGTHS, width, START_LEN, SEG };
