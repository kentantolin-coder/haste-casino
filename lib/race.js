// Derby Dash: up to 30 players each control a horse or dog. Tap to run faster, jump obstacles, grab power-ups.
// Each browser runs its own runner's physics (so jumps feel instant) and reports its position ~12x a second.
// The server keeps those reports plausible (no teleporting), decides power-ups, and records the finishing order.
const crypto = require('crypto');

const MAX_PLAYERS = 30;
const LENGTH = 6000;          // track length in world units
const COUNTDOWN_MS = 3800;
const AFTER_FIRST_MS = 20000; // the race ends this long after the winner crosses
const MAX_RACE_MS = 150000;
const PHYS = {                 // shared with the client (sent in the view)
  base: 150, max: 270, tap: 16, decay: 70, boost: 130, slowCap: 85,
  gravity: 2300, jumpV: 780, wingsGravity: 0.55, stumbleMs: 900, mudMs: 650,
};
const ITEMS = {
  boost: { icon: '⚡', name: 'Boost', ms: 2200 },
  shield: { icon: '🛡️', name: 'Shield', ms: 9000 },
  wings: { icon: '🪽', name: 'Wings', ms: 3500 },
  storm: { icon: '🌩️', name: 'Storm', ms: 1800 }, // slows everyone ahead of you
};
const COLORS = ['#e0503d', '#2f6fc0', '#e9b44c', '#2fae6a', '#9b5fe0', '#ff7ab6', '#f2f2f2', '#2b2f38', '#ff9f1c', '#2de2e6'];

function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Same obstacles and gems for everyone in a race.
function makeTrack(seed) {
  const r = rng(seed);
  const obstacles = [], gems = [];
  let x = 450;
  while (x < LENGTH - 250) {
    const roll = r();
    const type = roll < 0.45 ? 'hurdle' : roll < 0.75 ? 'mud' : 'rock';
    obstacles.push({ type, x: Math.round(x) });
    // Sometimes a double: two hurdles close together.
    if (type === 'hurdle' && r() < 0.18 && x < LENGTH - 500) { x += 150 + r() * 30; obstacles.push({ type: 'hurdle', x: Math.round(x) }); }
    x += 260 + r() * 260;
  }
  for (let gx = 650; gx < LENGTH - 300; gx += 480 + r() * 260) {
    // Keep gems clear of obstacles; some float high so you have to jump.
    if (obstacles.some(o => Math.abs(o.x - gx) < 70)) gx += 90;
    gems.push({ x: Math.round(gx), y: r() < 0.45 ? 95 : 18 });
  }
  return { length: LENGTH, obstacles, gems, seed };
}

class RaceTable {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.type = 'race';
    this.hostId = hostId;
    this.settings = { kind: opts.kind === 'dog' ? 'dog' : 'horse', maxPlayers: MAX_PLAYERS };
    this.players = {};
    this.phase = 'lobby'; // lobby | countdown | race | results
    this.raceNo = 0;
    this.round = 0;
    this.track = null;
    this.startAt = 0;
    this.firstFinishAt = 0;
    this.order = [];       // finishing order (private ids)
    this.result = null;
    this.events = [];      // recent storms etc. for the clients to animate
    this.clock = () => Date.now();
  }

  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }

  // ----- players -----
  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    if (Object.keys(this.players).length >= this.settings.maxPlayers) return `This race is full (${this.settings.maxPlayers} players max)`;
    const used = new Set(Object.values(this.players).map(q => q.color));
    this.players[id] = {
      id, name, connected: true, animal: this.settings.kind,
      color: COLORS.find(c => !used.has(c)) || COLORS[Object.keys(this.players).length % COLORS.length],
      racing: false, x: 0, y: 0, f: 0, at: 0, finish: null, item: null, effects: {}, got: [], hits: 0,
    };
    return null;
  }
  setLook(id, { animal, color } = {}) {
    const p = this.players[id];
    if (!p) return 'Join first';
    if (animal === 'horse' || animal === 'dog') p.animal = animal;
    if (COLORS.includes(color)) p.color = color;
    return null;
  }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    delete this.players[id];
    this.order = this.order.filter(x => x !== id);
    return null;
  }

  // ----- race flow -----
  start() {
    if (this.phase === 'countdown' || this.phase === 'race') return 'A race is already running';
    const racers = Object.values(this.players).filter(p => p.connected);
    if (!racers.length) return 'Nobody is here to race';
    this.raceNo++;
    this.track = makeTrack(crypto.randomInt(2 ** 31));
    for (const p of Object.values(this.players)) {
      Object.assign(p, { racing: p.connected, x: 0, y: 0, f: 0, at: 0, finish: null, item: null, effects: {}, got: [], hits: 0 });
    }
    this.order = [];
    this.result = null;
    this.events = [];
    this.firstFinishAt = 0;
    this.startAt = this.clock() + COUNTDOWN_MS;
    this.phase = 'countdown';
    this.round++;
    return null;
  }
  racers() { return Object.values(this.players).filter(p => p.racing); }

  // A runner reports where it is. Moves faster than physically possible are cut back.
  report(id, { x, y, f } = {}) {
    const p = this.players[id];
    if (!p || !p.racing || this.phase !== 'race' || p.finish !== null) return null;
    const now = this.clock();
    x = Number(x); y = Number(y) || 0;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const last = p.at || this.startAt;
    const dt = Math.max(0, now - last) / 1000;
    const fastest = (PHYS.max + PHYS.boost) * 1.25 * dt + 40; // allowance for network jitter
    p.x = Math.max(p.x, Math.min(x, p.x + fastest, LENGTH + 60));
    p.y = Math.max(0, Math.min(400, y));
    p.f = Math.floor(Number(f)) & 0xff;
    p.at = now;
    if (p.x >= LENGTH) {
      p.finish = now - this.startAt;
      this.order.push(id);
      if (!this.firstFinishAt) this.firstFinishAt = now;
      return 'finished';
    }
    return null;
  }

  // Grab a gem: the server picks the power-up. Runners further back get better ones.
  pickup(id, idx) {
    const p = this.players[id];
    idx = Math.floor(Number(idx));
    const gem = this.track?.gems[idx];
    if (!p || !p.racing || this.phase !== 'race' || !gem || p.got.includes(idx)) return null;
    if (Math.abs(p.x - gem.x) > 160) return null;
    p.got.push(idx);
    if (p.item) return null; // one item at a time
    const racers = this.racers();
    const ahead = racers.filter(q => q.x > p.x).length;
    const behindShare = racers.length > 1 ? ahead / (racers.length - 1) : 0; // 0 = leading, 1 = last
    const r = Math.random();
    const table = behindShare > 0.5
      ? [['storm', 0.3], ['boost', 0.35], ['wings', 0.2], ['shield', 0.15]]
      : behindShare > 0 ? [['boost', 0.35], ['wings', 0.25], ['shield', 0.25], ['storm', 0.15]]
        : [['shield', 0.45], ['wings', 0.3], ['boost', 0.25]];
    let acc = 0;
    p.item = (table.find(([, w]) => (acc += w) >= r) || ['boost'])[0];
    return 'item';
  }

  use(id) {
    const p = this.players[id];
    if (!p || !p.racing || this.phase !== 'race' || !p.item || p.finish !== null) return null;
    const item = p.item, now = this.clock();
    p.item = null;
    if (item === 'storm') {
      const victims = this.racers().filter(q => q !== p && q.x > p.x && q.finish === null);
      for (const q of victims) { if (q.effects.shield > now) q.effects.shield = 0; else q.effects.slow = now + ITEMS.storm.ms; }
      this.events.push({ kind: 'storm', by: p.id, victims: victims.map(v => v.id), at: now });
    } else {
      p.effects[item] = now + ITEMS[item].ms;
      this.events.push({ kind: item, by: p.id, at: now });
    }
    this.events = this.events.filter(e => now - e.at < 4000);
    return null;
  }

  // The client hit an obstacle while shielded: the shield is used up.
  hit(id) {
    const p = this.players[id];
    if (!p || !p.racing || this.phase !== 'race') return null;
    const now = this.clock();
    if (p.effects.shield > now) p.effects.shield = 0;
    else p.hits++;
    return null;
  }

  finishRace() {
    const racers = this.racers();
    const finished = this.order.map(id => this.players[id]).filter(Boolean);
    const dnf = racers.filter(p => p.finish === null).sort((a, b) => b.x - a.x);
    const standings = [...finished, ...dnf].map((p, i) => ({
      id: p.id, name: p.name, animal: p.animal, color: p.color, place: i + 1, time: p.finish, x: Math.min(LENGTH, Math.round(p.x)), hits: p.hits,
    }));
    this.result = { id: `${this.id}:${this.raceNo}`, standings, winners: standings[0] && standings[0].time !== null ? [standings[0].id] : [], played: 1 };
    this.phase = 'results';
    this.round++;
  }

  tick() {
    const now = this.clock();
    if (this.phase === 'countdown' && now >= this.startAt) { this.phase = 'race'; this.round++; return true; }
    if (this.phase === 'race') {
      const live = this.racers().filter(p => p.connected && p.finish === null);
      const allDone = this.order.length > 0 && live.length === 0;
      const nobody = this.racers().every(p => !p.connected);
      if (allDone || nobody || (this.firstFinishAt && now - this.firstFinishAt > AFTER_FIRST_MS) || now - this.startAt > MAX_RACE_MS) {
        this.finishRace();
        return true;
      }
    }
    return false;
  }

  // Compact positions, sent ~10x a second: [tag, x, y, flags, finished]
  positions() {
    return this.racers().map(p => [this.pub(p.id), Math.round(p.x), Math.round(p.y), p.f, p.finish !== null ? 1 : 0]);
  }

  viewFor(id) {
    const P = x => this.pub(x);
    const me = this.players[id];
    const now = this.clock();
    const live = fx => Object.fromEntries(Object.entries(fx).filter(([, t]) => t > now));
    const v = {
      kind: 'race', type: 'race', id: this.id, phase: this.phase, round: this.round, raceNo: this.raceNo,
      isHost: id === this.hostId, settings: this.settings, serverTime: now, startAt: this.startAt,
      endsAt: this.firstFinishAt ? this.firstFinishAt + AFTER_FIRST_MS : null,
      phys: PHYS, items: ITEMS, colors: COLORS,
      players: Object.values(this.players).map(p => ({
        id: P(p.id), name: p.name, animal: p.animal, color: p.color, connected: p.connected, racing: p.racing, finish: p.finish, effects: live(p.effects),
      })),
      finished: this.order.map(P),
      events: this.events.map(e => ({ ...e, by: P(e.by), victims: e.victims ? e.victims.map(P) : undefined })),
    };
    if (this.track && this.phase !== 'lobby') v.track = this.track;
    if (me) {
      v.me = { id: P(id), name: me.name, animal: me.animal, color: me.color, racing: me.racing, item: me.item, got: me.got, finish: me.finish, x: Math.round(me.x), effects: live(me.effects) };
    }
    if (this.result) {
      v.result = { ...this.result, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id) })) };
    }
    return v;
  }
}

module.exports = { RaceTable, makeTrack, rng, PHYS, ITEMS, LENGTH, MAX_PLAYERS };
