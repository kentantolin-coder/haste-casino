// Hero Dash: up to 30 players each pick a hero and race. Tap to run faster, jump obstacles, grab runes for power-ups.
// The host picks the course length, the place, and how many races make up a series (1 to 5).
// Each browser runs its own runner's physics (so jumps feel instant) and reports its position ~12x a second.
// The server keeps those reports plausible (no teleporting), decides power-ups, and records the finishing order.
const crypto = require('crypto');

const MAX_PLAYERS = 30;
const COURSES = {              // track length in world units (about 150 units a second at an easy pace)
  short: { name: 'Short', length: 3500 },
  medium: { name: 'Medium', length: 6000 },
  long: { name: 'Long', length: 9500 },
};
const LENGTH = COURSES.medium.length;
const PLACES = {
  sunfall: { name: 'Sunfall Arena', icon: '🌅', blurb: 'Dusk over the old arena. Barricades, boulders and mud.' },
  jungle: { name: 'Verdant Jungle', icon: '🌿', blurb: 'Fallen logs, mossy stones and sticky swamp.' },
  ember: { name: 'Ember Rift', icon: '🌋', blurb: 'Obsidian spikes, magma rocks and lava pools.' },
  frost: { name: 'Frostpeak Pass', icon: '❄️', blurb: 'Ice walls, snow boulders and deep snowdrifts.' },
};
// Original heroes. Each has one small perk. mods change the hero's own physics in the browser;
// the server applies the item perks.
const HEROES = {
  ranger: { name: 'Grove Ranger', icon: '🧝', perk: 'Windleap', desc: 'Jumps higher', mods: { jumpV: 880 } },
  assassin: { name: 'Veil Assassin', icon: '🥷', perk: 'Shadowstep', desc: 'Crashes stun you for half as long', mods: { stumbleMs: 450 } },
  sage: { name: 'Arcane Sage', icon: '🧙', perk: 'Spellweaver', desc: 'Your power-ups last 50% longer' },
  brute: { name: 'Stonehide Brute', icon: '🧌', perk: 'Thick hide', desc: 'Mud and pools barely slow you', mods: { mudFactor: 0.8 } },
  count: { name: 'Blood Count', icon: '🧛', perk: 'Night veil', desc: "Storms can't slow you" },
  djinn: { name: 'Storm Djinn', icon: '🧞', perk: 'Tempest', desc: 'Your storms last twice as long' },
  duelist: { name: 'Swift Duelist', icon: '🤺', perk: 'Momentum', desc: 'Every tap gives more speed', mods: { tap: 22 } },
  siren: { name: 'Coral Siren', icon: '🧜', perk: 'Slipstream', desc: 'Your speed fades more slowly', mods: { decay: 45 } },
  paladin: { name: 'Dawn Paladin', icon: '🦸', perk: 'Blessing', desc: 'Starts every race with a shield' },
  revenant: { name: 'Grave Revenant', icon: '🧟', perk: 'Grave loot', desc: 'Starts every race holding a power-up' },
};
const POINTS = [12, 10, 8, 7, 6, 5, 4, 3, 2]; // series points by place; other finishers get 1
const COUNTDOWN_MS = 3800;
const AFTER_FIRST_MS = 20000; // the race ends this long after the winner crosses
const INTERMISSION_MS = 15000; // between races of a series
const maxRaceMs = len => 60000 + len * 15;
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
function makeTrack(seed, length = LENGTH, place = 'sunfall') {
  const r = rng(seed);
  const LENGTH = length;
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
  return { length: LENGTH, obstacles, gems, seed, place };
}

const { Teams, TeamModeMixin } = require('./teams');

class RaceTable {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.type = 'race';
    this.hostId = hostId;
    this.settings = { course: 'medium', place: 'mix', rounds: 3, maxPlayers: MAX_PLAYERS };
    this.setSettings(opts);
    this.players = {};
    this.phase = 'lobby'; // lobby | countdown | race | results
    this.raceNo = 0;
    this.round = 0;
    this.track = null;
    this.startAt = 0;
    this.firstFinishAt = 0;
    this.order = [];       // finishing order (private ids)
    this.result = null;    // the finished series (what goes into the Hall of Fame)
    this.raceResult = null; // the last race
    this.series = null;
    this.nextAt = 0;
    this.events = [];      // recent storms etc. for the clients to animate
    this.teams = new Teams(); // relay mode: one teammate runs each leg, the team's times add up
    this.clock = () => Date.now();
  }
  canEditTeams() { return !this.inSeries() || this.phase === 'lobby'; }
  teamCount() { return Object.keys(this.players).length; }
  relay() { return this.series && this.series.relay; }
  // who runs this leg for a team (a team with fewer members than legs sends someone twice)
  runnerOf(t, leg) { return t.members.length ? t.members[(leg - 1) % t.members.length] : null; }

  inSeries() { return !!this.series && !this.series.done; }
  setSettings({ course, place, rounds } = {}) {
    if (this.inSeries() && this.phase !== 'lobby') return 'Change the settings after this series';
    if (COURSES[course]) this.settings.course = course;
    if (PLACES[place] || place === 'mix') this.settings.place = place;
    rounds = Math.floor(Number(rounds));
    if (rounds >= 1 && rounds <= 5) this.settings.rounds = rounds;
    return null;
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
      id, name, connected: true, hero: Object.keys(HEROES)[crypto.randomInt(Object.keys(HEROES).length)],
      color: COLORS.find(c => !used.has(c)) || COLORS[Object.keys(this.players).length % COLORS.length],
      racing: false, x: 0, y: 0, f: 0, at: 0, finish: null, item: null, effects: {}, got: [], hits: 0,
    };
    return null;
  }
  setLook(id, { hero, color } = {}) {
    const p = this.players[id];
    if (!p) return 'Join first';
    if (Object.hasOwn(HEROES, hero)) {
      if (p.racing && (this.phase === 'race' || this.phase === 'countdown')) return 'Pick your hero after this race';
      p.hero = hero;
    }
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
  // Host's start button: the next race of the series, or a new series.
  start() {
    if (this.phase === 'countdown' || this.phase === 'race') return 'A race is already running';
    const racers = Object.values(this.players).filter(p => p.connected);
    if (!racers.length) return 'Nobody is here to race';
    if (!this.inSeries()) {
      const order = Object.keys(PLACES).sort(() => Math.random() - 0.5);
      let relay = null;
      if (this.teams.on) {
        if (racers.length < 4) return 'Relay mode needs at least 4 players';
        this.teams.form(racers.map(p => p.id));
        relay = { legs: Math.max(...this.teams.list.map(t => t.members.length)), total: {}, legs_: {} };
        for (const t of this.teams.list) { relay.total[t.i] = 0; relay.legs_[t.i] = []; }
      } else this.teams.reset();
      this.series = { no: (this.series?.no || 0) + 1, race: 0, rounds: relay ? relay.legs : this.settings.rounds, course: this.settings.course, place: this.settings.place, mix: order, pts: {}, wins: {}, best: {}, names: {}, done: false, relay };
      this.result = null;
      this.raceResult = null;
    }
    const se = this.series;
    se.race++;
    this.raceNo++;
    const place = se.place === 'mix' ? se.mix[(se.race - 1) % se.mix.length] : se.place;
    this.track = makeTrack(crypto.randomInt(2 ** 31), COURSES[se.course].length, place);
    this.startAt = this.clock() + COUNTDOWN_MS;
    for (const p of Object.values(this.players)) {
      Object.assign(p, { racing: p.connected, x: 0, y: 0, f: 0, at: 0, finish: null, item: null, effects: {}, got: [], hits: 0 });
      if (se.relay) p.racing = p.connected && this.teams.list.some(t => this.runnerOf(t, se.race) === p.id);
      if (!p.racing) continue;
      if (p.hero === 'paladin') p.effects.shield = this.startAt + 8000;
      if (p.hero === 'revenant') p.item = ['boost', 'wings', 'shield'][crypto.randomInt(3)];
    }
    this.order = [];
    this.nextAt = 0;
    this.events = [];
    this.firstFinishAt = 0;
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
    const L = this.track.length;
    p.x = Math.max(p.x, Math.min(x, p.x + fastest, L + 60));
    p.y = Math.max(0, Math.min(400, y));
    p.f = Math.floor(Number(f)) & 0xff;
    p.at = now;
    if (p.x >= L) {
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
    const longer = p.hero === 'sage' ? 1.5 : 1;
    if (item === 'storm') {
      const ms = ITEMS.storm.ms * longer * (p.hero === 'djinn' ? 2 : 1);
      const victims = this.racers().filter(q => q !== p && q.x > p.x && q.finish === null && q.hero !== 'count');
      for (const q of victims) { if (q.effects.shield > now) q.effects.shield = 0; else q.effects.slow = now + ms; }
      this.events.push({ kind: 'storm', by: p.id, victims: victims.map(v => v.id), at: now });
    } else {
      p.effects[item] = now + ITEMS[item].ms * longer;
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
    const racers = this.racers(), se = this.series, L = this.track.length;
    const finished = this.order.map(id => this.players[id]).filter(Boolean);
    const dnf = racers.filter(p => p.finish === null).sort((a, b) => b.x - a.x);
    const standings = [...finished, ...dnf].map((p, i) => ({
      id: p.id, name: p.name, hero: p.hero, color: p.color, place: i + 1, time: p.finish, x: Math.min(L, Math.round(p.x)), hits: p.hits,
      points: p.finish === null ? 0 : POINTS[i] ?? 1,
    }));
    for (const s of standings) {
      se.pts[s.id] = (se.pts[s.id] || 0) + s.points;
      se.names[s.id] = { name: s.name, hero: s.hero, color: s.color };
      if (s.place === 1 && s.time !== null) se.wins[s.id] = (se.wins[s.id] || 0) + 1;
      if (s.time !== null && (se.best[s.id] == null || s.time < se.best[s.id])) se.best[s.id] = s.time;
    }
    this.raceResult = { id: `${this.id}:${this.raceNo}`, race: se.race, rounds: se.rounds, place: this.track.place, course: se.course, length: L, standings };
    if (se.relay) this.relayLeg(standings);
    this.phase = 'results';
    this.round++;
    if (se.relay && se.race >= se.rounds) { se.done = true; this.result = this.relayResult(); }
    else if (se.race >= se.rounds) {
      se.done = true;
      const table = this.seriesTable();
      this.result = { id: `${this.id}:s${se.no}`, rounds: se.rounds, standings: table, winners: table[0] && table[0].points > 0 ? [table[0].id] : [], played: 1 };
    } else this.nextAt = this.clock() + INTERMISSION_MS;
  }

  // Relay: add this leg's time to each team. A runner who didn't finish (or left) gets the slowest time plus 10s.
  relayLeg(standings) {
    const se = this.series, R = se.relay;
    const times = standings.filter(s => s.time != null).map(s => s.time);
    const penalty = (times.length ? Math.max(...times) : maxRaceMs(this.track.length)) + 10000;
    for (const t of this.teams.list) {
      const id = this.runnerOf(t, se.race), s = standings.find(x => x.id === id);
      const time = s && s.time != null ? s.time : null;
      R.total[t.i] += time ?? penalty;
      R.legs_[t.i].push({ id, name: this.players[id]?.name || '?', time, counted: time ?? penalty });
    }
  }
  relayResult() {
    const R = this.series.relay;
    const rows = this.teams.list.map(t => ({ team: t, score: -R.total[t.i] })).sort((a, b) => b.score - a.score);
    const res = this.teams.playerResult(`${this.id}:s${this.series.no}`, rows, id => this.players[id]?.name || '?', { rounds: this.series.rounds, played: 1, relay: true });
    // the Hall of Fame keeps each runner's own leg time
    for (const s of res.standings) {
      const legs = R.legs_[s.team].filter(l => l.id === s.id && l.time != null);
      Object.assign(s, { time: legs.length ? Math.min(...legs.map(l => l.time)) : null, hero: this.players[s.id]?.hero, color: this.players[s.id]?.color, points: 0, wins: 0 });
    }
    res.winners = rows.length ? rows.filter(r => r.score === rows[0].score).flatMap(r => r.team.members) : [];
    for (const t of res.teams) t.score = R.total[t.i];
    return res;
  }

  // Series standings: points, then race wins, then best time.
  seriesTable() {
    const se = this.series;
    if (!se) return [];
    const rows = Object.keys(se.names).map(id => ({
      id, ...se.names[id], ...(this.players[id] ? { name: this.players[id].name, hero: this.players[id].hero, color: this.players[id].color } : {}),
      points: se.pts[id] || 0, wins: se.wins[id] || 0, time: se.best[id] ?? null,
    }));
    rows.sort((a, b) => b.points - a.points || b.wins - a.wins || (a.time ?? 1e12) - (b.time ?? 1e12));
    rows.forEach((r, i) => { r.place = i > 0 && r.points === rows[i - 1].points && r.wins === rows[i - 1].wins && r.time === rows[i - 1].time ? rows[i - 1].place : i + 1; });
    return rows;
  }

  tick() {
    const now = this.clock();
    if (this.phase === 'countdown' && now >= this.startAt) { this.phase = 'race'; this.round++; return true; }
    if (this.phase === 'race') {
      const live = this.racers().filter(p => p.connected && p.finish === null);
      const allDone = this.order.length > 0 && live.length === 0;
      const nobody = this.racers().every(p => !p.connected);
      if (allDone || nobody || (this.firstFinishAt && now - this.firstFinishAt > AFTER_FIRST_MS) || now - this.startAt > maxRaceMs(this.track.length)) {
        this.finishRace();
        return true;
      }
    }
    // Between races of a series the next one starts by itself.
    if (this.phase === 'results' && this.nextAt && now >= this.nextAt) {
      this.nextAt = 0;
      if (!this.start()) return true;
      this.nextAt = now + INTERMISSION_MS; // nobody here: try again later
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
      phys: PHYS, items: ITEMS, colors: COLORS, heroes: HEROES, places: PLACES, courses: COURSES, nextAt: this.nextAt || null,
      players: Object.values(this.players).map(p => ({
        id: P(p.id), name: p.name, hero: p.hero, color: p.color, connected: p.connected, racing: p.racing, finish: p.finish, effects: live(p.effects),
      })),
      finished: this.order.map(P),
      events: this.events.map(e => ({ ...e, by: P(e.by), victims: e.victims ? e.victims.map(P) : undefined })),
    };
    if (this.track && this.phase !== 'lobby') v.track = this.track;
    if (me) {
      v.me = { id: P(id), name: me.name, hero: me.hero, color: me.color, racing: me.racing, item: me.item, got: me.got, finish: me.finish, x: Math.round(me.x), effects: live(me.effects) };
    }
    if (this.series) {
      const se = this.series;
      v.series = { no: se.no, race: se.race, rounds: se.rounds, course: se.course, place: se.place, done: se.done, table: this.seriesTable().map(r => ({ ...r, id: P(r.id) })) };
    }
    v.teams = this.teamsView(id, x => this.players[x]?.name || '?');
    const R = this.relay();
    if (R) v.relay = { legs: R.legs, leg: this.series.race, total: R.total, done: this.series.done,
      teams: this.teams.list.map(t => ({ i: t.i, runner: P(this.runnerOf(t, this.series.race)), legs: R.legs_[t.i].map(l => ({ ...l, id: P(l.id) })), next: this.series.race < R.legs ? P(this.runnerOf(t, this.series.race + 1)) : null })) };
    if (this.raceResult) v.raceResult = { ...this.raceResult, standings: this.raceResult.standings.map(s => ({ ...s, id: P(s.id) })) };
    if (this.result) {
      v.result = { ...this.result, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id) })),
        teams: this.result.teams && this.result.teams.map(t => ({ ...t, members: t.members.map(P) })) };
    }
    return v;
  }
}

Object.assign(RaceTable.prototype, TeamModeMixin);
module.exports = { RaceTable, makeTrack, rng, PHYS, ITEMS, LENGTH, MAX_PLAYERS, COURSES, PLACES, HEROES, POINTS };
