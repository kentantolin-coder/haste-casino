// Party Royale: a tournament of real-time mini-games for up to 30 players, won by elimination or by points.
// (Red Light Green Light, Bomb Tag, Falling Tiles, Glass Bridge, Jump or Die, King of the Hill, Coin Rush,
// Meteor Shower, Don't Stop Running, Human Bowling, Avalanche, Hook Arena, Obstacle Rush, Safe Spot) that knocks some players out,
// and the last few fight it out in the Battle Arena for the crown.
// Each browser runs its own bean and reports where it is; the server checks the reports (speed, bounds),
// decides who is out, and streams everyone's position to the room.
const crypto = require('crypto');
const RS = require('../public/royale-shared.js');
const Bots = require('./royale-bots.js');

const MAX_PLAYERS = 30;
const INTRO_MS = 7000, COUNT_MS = 3500, RESULTS_MS = 7000;
const LEFT_MS = 8000;    // no position report for this long during a round: out
const AIR_MAX = 900;     // longest believable jump
const TILE_DELAY = 650;  // a tile drops this long after it is stepped on
const RED_GRACE = 380;   // moving this soon after the light turns red is forgiven (network delay)

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

const { Teams, TeamModeMixin } = require('./teams');

class RoyaleGame {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.type = 'royale';
    this.hostId = hostId;
    this.settings = { win: 'elim', modes: [...RS.PLAYLISTS.standard], order: 'classic', botSkill: 'normal', maxPlayers: MAX_PLAYERS };
    this.setSettings(opts);
    this.players = {};
    this.phase = 'lobby'; // lobby | intro | countdown | play | results | final
    this.plan = [];
    this.roundNo = 0;
    this.round = null;
    this.deadline = 0;
    this.feed = []; this.feedN = 0;
    this.elim = [];
    this.result = null;
    this.gameNo = 0;
    this.knocks = []; this.tileEv = []; this.fx = [];
    this.teams = new Teams(); // squads: a squad goes through if any member does; the last squad standing wins
    this.clock = () => Date.now();
  }
  canEditTeams() { return this.phase === 'lobby' || this.phase === 'final'; }
  teamCount() { return Object.keys(this.players).length; }
  get squads() { return this.teams.on && this.teams.list.length > 0; }
  // number of squads with someone still in the round
  squadsLeft(list) { return new Set(list.map(p => this.teams.of[p.id] ?? 'solo:' + p.id)).size; }

  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    const n = Object.keys(this.players).length;
    if (n >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} players max)`;
    this.players[id] = { id, name, connected: true, color: RS.COLORS[n % RS.COLORS.length], hat: RS.HATS[(n * 3 + 1) % RS.HATS.length], hero: RS.HEROES[n % RS.HEROES.length], skin: RS.SKINS[(n * 5 + 1) % RS.SKINS.length],
      alive: false, inRound: false, out: false, q: false, x: 0, y: 0, z: 0, f: 0, layer: 1, posAt: 0, airSince: 0, spawnN: 0, survived: 0, actReady: 0 };
    if (this.phase !== 'lobby' && this.phase !== 'final') this.say(`👋 ${name} joined and will play the next game`);
    return null;
  }
  // ----- bots: computer players the host can add to fill the room -----
  get bots() { return Object.values(this.players).filter(p => p.bot); }
  addBots(n) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Add bots between games';
    n = Math.max(1, Math.min(29, Math.floor(Number(n) || 1)));
    const free = MAX_PLAYERS - Object.keys(this.players).length;
    if (free <= 0) return `This room is full (${MAX_PLAYERS} players max)`;
    const used = new Set(Object.values(this.players).map(p => p.name));
    for (let i = 0; i < Math.min(n, free); i++) {
      const pool = Bots.NAMES.filter(x => !used.has('🤖 ' + x));
      const name = '🤖 ' + (pool.length ? pool[crypto.randomInt(pool.length)] : 'Bot ' + (this.bots.length + 1));
      used.add(name);
      const id = 'bot:' + crypto.randomBytes(6).toString('hex');
      this.join(id, name);
      const p = this.players[id];
      p.bot = { skill: Bots.SKILL[this.settings.botSkill] };
      p.color = RS.COLORS[crypto.randomInt(RS.COLORS.length)];
      p.hero = RS.HEROES[crypto.randomInt(RS.HEROES.length)];
      p.skin = RS.SKINS[crypto.randomInt(RS.SKINS.length)];
      p.hat = RS.HATS[crypto.randomInt(RS.HATS.length)];
    }
    return null;
  }
  removeBots() {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Remove bots between games';
    for (const p of this.bots) delete this.players[p.id];
    this.elim = this.elim.filter(id => this.players[id]);
    return null;
  }
  setBotSkill(level) {
    if (!Bots.SKILL[level]) return null;
    this.settings.botSkill = level;
    for (const p of this.bots) p.bot.skill = Bots.SKILL[level];
    return null;
  }
  // a knockback: browsers hear about it through ry:knock, bots feel it straight away
  knock(o, vx, vy) {
    this.knocks.push({ id: this.pub(o.id), vx, vy });
    if (o.bot) Bots.knockBot(o, vx, vy, this.clock());
  }
  // the result as it goes into the Hall of Fame: people only
  rankedResult() {
    const r = this.result;
    if (!r) return null;
    const human = id => this.players[id] && !this.players[id].bot;
    return { ...r, standings: r.standings.filter(s => human(s.id)), winners: r.winners.filter(human) };
  }

  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    const p = this.players[id];
    if (this.isActive(p)) this.eliminate(p, 'was removed');
    delete this.players[id];
    this.elim = this.elim.filter(x => x !== id);
    return null;
  }
  // length: a preset list of rounds; modes: the host's own pick; toggle: add or remove one round; win: elim | points
  setSettings({ length, order, modes, toggle, win } = {}) {
    if (this.phase && this.phase !== 'lobby' && this.phase !== 'final') return 'Change the settings between games';
    const pick = list => RS.PRE.filter(m => list.includes(m));
    if (RS.PLAYLISTS[length]) this.settings.modes = [...RS.PLAYLISTS[length]];
    if (Array.isArray(modes)) this.settings.modes = pick(modes);
    if (RS.PRE.includes(toggle)) {
      const on = this.settings.modes.includes(toggle);
      this.settings.modes = pick(on ? this.settings.modes.filter(m => m !== toggle) : [...this.settings.modes, toggle]);
    }
    if (order === 'classic' || order === 'shuffle') this.settings.order = order;
    if (win === 'elim' || win === 'points') this.settings.win = win;
    return null;
  }
  get points() { return this.settings.win === 'points'; }
  setLook(id, { color, hat, hero, skin } = {}) {
    const p = this.players[id];
    if (!p) return null;
    if (RS.COLORS.includes(color)) p.color = color;
    if (RS.HATS.includes(hat)) p.hat = hat;
    if (RS.HEROES.includes(hero)) p.hero = hero;
    if (RS.SKINS.includes(skin)) p.skin = skin;
    return null;
  }
  say(text, kind = 'info') { this.feed.push({ n: ++this.feedN, text, kind }); if (this.feed.length > 12) this.feed.shift(); }

  // ----- tournament -----
  start() {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'A game is already running';
    const ready = Object.values(this.players).filter(p => p.connected);
    if (ready.length < 2) return 'Need at least 2 players';
    if (this.teams.on && ready.length < 4) return 'Squads need at least 4 players (add bots to fill up)';
    if (this.teams.on) this.teams.form(ready.map(p => p.id)); else this.teams.reset();
    const pre = this.settings.order === 'shuffle' ? shuffle([...this.settings.modes]) : [...this.settings.modes];
    this.plan = [...pre, 'arena'];
    for (const p of Object.values(this.players)) Object.assign(p, { alive: p.connected, inRound: false, out: false, q: false, survived: 0, outRound: 0, points: 0, roundPts: 0 });
    this.startCount = ready.length;
    this.finalSize = Math.min(ready.length, Math.max(2, Math.min(6, Math.ceil(ready.length / 5))));
    this.elim = []; this.result = null; this.feed = []; this.gameNo++;
    this.say(this.points ? `🎉 Party Royale begins with ${ready.length} players. ${this.plan.length} rounds, most points wins!` : `🎉 Party Royale begins with ${ready.length} players. ${this.plan.length} rounds to the crown!`);
    this.beginRound(1);
    return null;
  }

  alivePlayers() { return Object.values(this.players).filter(p => p.alive); }
  isActive(p) { return !!(p && p.inRound && !p.out && !p.q && this.round); }
  active() { return Object.values(this.players).filter(p => this.isActive(p)); }

  beginRound(n) {
    const now = this.clock();
    const mode = this.plan[n - 1];
    if (this.points) {
      // score mode: everyone here plays every round, late joiners included
      if (!mode) return this.finishPoints();
      for (const p of Object.values(this.players)) { p.alive = p.connected; if (p.points == null) p.points = 0; }
      if (this.alivePlayers().length < 1) return this.finishPoints();
    }
    // anyone who dropped out between rounds is out
    for (const p of this.alivePlayers()) if (!p.connected) { p.alive = false; p.outRound = n; this.elim.push(p.id); }
    const alive = shuffle(this.alivePlayers());
    if (!this.points && (alive.length <= 1 || (this.squads && this.squadsLeft(alive) <= 1))) return this.finish(alive.map(p => p.id));
    const preLeft = this.plan.length - n; // rounds left before the final, not counting this one
    let keep;
    if (!mode) return this.finish(alive.map(p => p.id));
    if (this.points) keep = RS.MODES[mode].kind === 'race' ? alive.length : 1;
    else if (mode === 'arena') keep = 1;
    else if (alive.length <= this.finalSize) keep = alive.length;
    else keep = Math.max(this.finalSize, Math.floor(alive.length - (alive.length - this.finalSize) / (preLeft)));
    // a round that cannot send anyone home is skipped (small groups go to the final sooner)
    if (!this.points && mode !== 'arena' && keep >= alive.length) {
      this.say(`⏭️ ${RS.MODES[mode].name} skipped: only ${alive.length} players left`, 'info');
      return this.beginRound(n + 1);
    }
    const seed = crypto.randomInt(1e9);
    const lay = RS.layout(mode, seed);
    const spots = RS.spawns(mode, alive.length, seed);
    this.roundNo = n;
    this.round = { n, mode, seed, keep, startCount: alive.length, t0: 0, endAt: 0, order: [], outs: [], lay, wave: 0, fuseAt: 0, waveOn: false, nextWave: 0, cyc: null, fall: null, result: null, glass: null, prevT: 0 };
    for (const p of Object.values(this.players)) p.inRound = false;
    alive.forEach((p, i) => Object.assign(p, { inf: false, infAt: 0, cure: false, inRound: true, out: false, q: false, x: spots[i].x, y: spots[i].y, z: 0, layer: 1, posAt: now, airSince: 0, ref: null, bomb: false, passReady: 0, actReady: 0, prog: 0, waitTp: 0, ai: p.bot ? Bots.freshBrain() : null, spawnN: p.spawnN + 1 }));
    this.phase = 'intro';
    this.deadline = now + INTRO_MS;
    const M = RS.MODES[mode];
    this.say(`${M.icon} Round ${n}: ${M.name}`, 'round');
  }

  startPlay(now) {
    const r = this.round;
    this.phase = 'play';
    r.t0 = now;
    r.endAt = now + RS.MODES[r.mode].time;
    this.deadline = r.endAt;
    for (const p of this.active()) p.posAt = now;
    if (r.mode === 'tiles') r.fall = [new Array(RS.hexes.length).fill(0), new Array(RS.hexes.length).fill(0)];
    if (r.mode === 'bomb') this.newWave(now);
    if (r.mode === 'safe') this.newCycle(now);
    if (r.mode === 'glass') r.glass = { safe: Array.from({ length: RS.GLASS.rows }, () => crypto.randomInt(2)), broken: [], proven: [] };
    if (r.mode === 'coins') {
      r.coins = []; r.coinN = 0;
      const n = Math.max(10, Math.min(42, Math.round(this.active().length * 1.3) + 6));
      for (let i = 0; i < n; i++) this.addCoin();
    }
    if (r.mode === 'meteor') r.metI = 0;
    if (r.mode === 'pixel') {
      const pics = shuffle([...RS.PICS]), qs = pics.slice(0, RS.PIXEL.count).map(([pic, name]) => {
        const opts = shuffle([name, ...shuffle(RS.PICS.filter(x => x[1] !== name)).slice(0, 3).map(x => x[1])]);
        return { pic, opts, ans: opts.indexOf(name) };
      });
      r.pix = { qs, i: 0, locks: {}, revealed: false, ver: 0 };
      this.pixelTimes(now + RS.PIXEL.lead);
      for (const p of this.active()) { p.prog = 0; p.pixT = 0; }
    }
    if (r.mode === 'virus') {
      r.coins = []; r.coinN = 0; r.nextCure = now + 1500;
      const act = shuffle(this.active()), n = Math.max(1, Math.min(act.length - 1, Math.round(act.length / 5)));
      act.slice(0, n).forEach((p, k) => { p.inf = true; p.infAt = now - n + k; p.passReady = now + 1500; });
      this.say(`🦠 ${n} player${n > 1 ? 's are' : ' is'} infected. Run!`, 'info');
    }
    r.prevT = 0; r.lastStep = now;
  }
  addCoin(x, y) {
    const r = this.round, F = RS.FIELD;
    if (x == null) {
      // somewhere open, not right on top of a player
      for (let k = 0; k < 8; k++) {
        x = 50 + crypto.randomInt(F.w - 100); y = 50 + crypto.randomInt(F.h - 100);
        if (!this.active().some(p => Math.hypot(p.x - x, p.y - y) < 120)) break;
      }
    }
    r.coins.push({ id: ++r.coinN, x: Math.round(Math.max(30, Math.min(F.w - 30, x))), y: Math.round(Math.max(30, Math.min(F.h - 30, y))) });
  }
  pixelTimes(askAt) {
    const X = this.round.pix, P = RS.PIXEL;
    Object.assign(X, { askAt, revealAt: askAt + P.ask, nextAt: askAt + P.ask + P.show, locks: {}, revealed: false });
    X.ver++;
  }
  // Pixel Detective: DIVE on an answer pad locks in your guess for this picture
  lockAnswer(p, now) {
    const X = this.round.pix;
    if (!X || now < X.askAt || now >= X.revealAt || X.locks[p.id]) return;
    const pad = RS.padAt(p.x, p.y, 40);
    if (pad < 0) return;
    X.locks[p.id] = { pad, t: now - X.askAt };
    X.ver++;
    this.fx.push({ k: 'lock', x: Math.round(p.x), y: Math.round(p.y), id: this.pub(p.id) });
  }
  // Virus Outbreak: cure vials ride along with the positions, like the coins
  addCure() {
    const r = this.round, V = RS.VIRUS;
    let x, y;
    for (let k = 0; k < 10; k++) {
      x = 80 + crypto.randomInt(V.w - 160); y = 80 + crypto.randomInt(V.h - 160);
      if (!this.active().some(p => p.inf && Math.hypot(p.x - x, p.y - y) < 200)) break;
    }
    r.coins.push({ id: ++r.coinN, x, y });
  }
  // progress toward qualifying in the meter modes (hill: ms in the zone, coins: coins held)
  prog(p) { const m = this.round && this.round.mode; return m === 'hill' || m === 'coins' || m === 'pixel' ? p.prog || 0 : p.x; }

  // ----- reports from the browsers -----
  move(id, d) {
    const p = this.players[id];
    if (!p || !p.inRound || p.out || !Array.isArray(d) || this.phase !== 'play') return;
    const now = this.clock(), lay = this.round.lay;
    let x = num(d[0], p.x), y = num(d[1], p.y);
    if (p.waitTp) {
      if (Math.hypot(x - p.x, y - p.y) > 120 && now < p.waitTp) return;
      p.waitTp = 0;
    }
    const z = Math.max(0, Math.min(60, num(d[2]))), tp = d[4] === 1;
    const dt = Math.max(0, now - p.posAt);
    const dx = x - p.x, dy = y - p.y, dist = Math.hypot(dx, dy), max = 1.1 * dt + 50;
    const backToFlag = tp && this.round.mode === 'obstacle' && x <= p.x + 1;
    if (dist > max && !backToFlag) { x = p.x + dx / dist * max; y = p.y + dy / dist * max; }
    const pad = lay.open ? -200 : RS.R;
    p.x = Math.max(pad, Math.min(lay.w - pad, x));
    p.y = Math.max(pad, Math.min(lay.h - pad, y));
    if (z > 0 && !p.airSince) p.airSince = now;
    if (z === 0) p.airSince = 0;
    p.z = z;
    p.f = num(d[3], p.f);
    p.posAt = now;
  }
  // Glass Bridge: a fall sends you back to the start deck, not out of the game.
  backToStart(p, now, fx, text) {
    if (fx) this.fx.push({ k: fx, x: Math.round(p.x), y: Math.round(p.y), id: this.pub(p.id) });
    Object.assign(p, { x: 70 + crypto.randomInt(150), y: 130 + crypto.randomInt(440), z: 0, airSince: 0, posAt: now, spawnN: p.spawnN + 1, waitTp: p.bot ? 0 : now + 2500 });
    if (p.bot) p.ai = Bots.freshBrain();
    this.say(`💥 ${text} · back to the start`, 'out');
  }
  grounded(p, now) { return p.z === 0 || (p.airSince && now - p.airSince > AIR_MAX); }

  // Dive: knocks nearby players back (not in Red Light, Green Light).
  act(id) {
    const p = this.players[id], now = this.clock();
    if (!this.isActive(p) || this.phase !== 'play' || now < p.actReady) return;
    p.actReady = now + 800;
    if (this.round.mode === 'lights') return;
    if (this.round.mode === 'hook') return this.throwHook(p, now);
    if (this.round.mode === 'pixel') { p.actReady = now + 250; return this.lockAnswer(p, now); }
    const power = this.round.mode === 'arena' ? 780 : 560;
    const fx = Math.cos(p.f), fy = Math.sin(p.f);
    for (const o of this.active()) {
      if (o === p || o.layer !== p.layer) continue;
      const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy);
      if (d > 78 || (d > 36 && (dx * fx + dy * fy) / d < 0.25)) continue;
      const nx = d ? dx / d : fx, ny = d ? dy / d : fy;
      this.knock(o, Math.round(nx * power), Math.round(ny * power));
      if (this.round.mode === 'coins' && o.prog > 0) {
        o.prog--;
        this.addCoin(o.x + nx * 90, o.y + ny * 90);
        this.fx.push({ k: 'steal', x: Math.round(o.x), y: Math.round(o.y), id: this.pub(o.id) });
      }
    }
  }

  // Hook Arena: the hook flies straight ahead and yanks the first player it touches toward the thrower.
  throwHook(p, now) {
    p.actReady = now + 1100;
    const H = RS.HOOK, fx = Math.cos(p.f), fy = Math.sin(p.f);
    let best = null;
    for (const o of this.active()) {
      if (o === p) continue;
      const dx = o.x - p.x, dy = o.y - p.y, along = dx * fx + dy * fy;
      if (along < 10 || along > H.range) continue;
      if (Math.abs(dx * fy - dy * fx) > RS.R + 12) continue;
      if (!best || along < best.along) best = { o, along };
    }
    const end = best ? best.along : H.range;
    this.fx.push({ k: 'hook', x: Math.round(p.x), y: Math.round(p.y), x2: Math.round(p.x + fx * end), y2: Math.round(p.y + fy * end), hit: !!best });
    if (!best) return;
    const o = best.o, pull = H.pull * Math.min(1, 0.55 + best.along / H.range);
    this.knock(o, Math.round(-fx * pull), Math.round(-fy * pull));
    this.say(`🪝 ${p.name} hooked ${o.name}`, 'info');
  }

  // ----- outcomes -----
  eliminate(p, why) {
    if (!p || p.out) return;
    const now = this.clock();
    p.out = true; p.outAt = now; p.bomb = false; p.outRound = this.round.n;
    this.round.outs.push(p.id);
    this.elim.push(p.id);
    this.fx.push({ k: why === 'blew up' ? 'boom' : 'out', x: Math.round(p.x), y: Math.round(p.y), id: this.pub(p.id) });
    const icon = { 'got caught by the wall': '🧱', 'fell in a pit': '🕳️', 'got bowled over': '🎳', 'was flattened by a log': '🪵', 'was hit by a boulder': '🪨', 'was buried in the snow': '❄️', 'fell in the lava': '🌋', 'got squashed by a meteor': '☄️', 'blew up': '💥', 'was still infected': '🦠', 'moved on red': '🚨', 'fell': '🕳️', 'fell off': '🌊', 'left': '🚪' }[why] || '❌';
    this.say(`${icon} ${p.name} ${why}`, 'out');
  }
  qualify(p) {
    const r = this.round;
    if (p.q || p.out || r.order.length >= r.keep) return;
    p.q = true;
    r.order.push(p.id);
    this.say(this.points ? `✅ ${p.name} finished ${r.order.length === 1 ? 'first' : '#' + r.order.length}` : `✅ ${p.name} qualified (${r.order.length}/${r.keep})`, 'q');
  }

  endRound() {
    if (this.points) return this.endRoundPoints();
    const r = this.round, now = this.clock(), kind = RS.MODES[r.mode].kind;
    const inRound = Object.values(this.players).filter(p => p.inRound);
    let qualified;
    if (kind === 'race') {
      qualified = [...r.order];
      // whoever did not make it, furthest last so they are the first to be let back in below
      const rest = inRound.filter(p => !p.q && !p.out).sort((a, b) => this.prog(a) - this.prog(b));
      for (const p of rest) this.eliminate(p, r.mode === 'lights' ? 'did not reach the line' : r.mode === 'hill' ? 'ran out of time' : r.mode === 'coins' ? 'did not collect enough' : 'did not finish');
    } else {
      qualified = inRound.filter(p => !p.out).map(p => p.id);
    }
    // never knock out everyone: let the last ones out back in
    const min = r.mode === 'arena' ? 1 : Math.min(2, r.startCount);
    while (qualified.length < min && r.outs.length) {
      const id = r.outs.pop(), p = this.players[id];
      this.elim = this.elim.filter(x => x !== id);
      if (!p) continue;
      p.out = false; p.outRound = 0;
      qualified.push(id);
      this.say(`🍀 ${p.name} gets a lucky second chance`, 'q');
    }
    if (r.mode === 'arena') return this.finish(qualified);
    // squads: anyone whose squadmate went through is carried through too
    if (this.squads) {
      const teamsIn = new Set(qualified.map(id => this.teams.of[id]).filter(i => i != null));
      for (const p of inRound) {
        if (qualified.includes(p.id) || !teamsIn.has(this.teams.of[p.id]) || !p.connected) continue;
        qualified.push(p.id);
        p.out = false; p.outRound = 0;
        this.elim = this.elim.filter(x => x !== p.id);
        this.say(`🤝 ${p.name} is carried through by their squad`, 'q');
      }
    }
    for (const p of inRound) {
      if (qualified.includes(p.id)) { p.survived++; p.q = true; } else p.alive = false;
    }
    r.result = { q: qualified, out: r.outs.filter(id => !qualified.includes(id)) };
    this.phase = 'results';
    this.deadline = now + RESULTS_MS;
  }

  // Score mode: rank everyone in the round and hand out points (12, 10, 8, 7, ... then 1).
  endRoundPoints() {
    const r = this.round, now = this.clock(), kind = RS.MODES[r.mode].kind;
    const inRound = Object.values(this.players).filter(p => p.inRound);
    const groups = [];
    if (kind === 'race') {
      for (const id of r.order) groups.push([id]);
      for (const p of inRound.filter(p => !p.q && !p.out).sort((a, b) => this.prog(b) - this.prog(a))) groups.push([p.id]);
    } else {
      const alive = inRound.filter(p => !p.out).map(p => p.id);
      if (alive.length) groups.push(alive);
    }
    for (const id of [...r.outs].reverse()) if (!groups.some(g => g.includes(id))) groups.push([id]);
    let place = 1;
    const table = [];
    for (const g of groups) {
      const pts = RS.POINTS[place - 1] || 1;
      for (const id of g) { const p = this.players[id]; if (!p) continue; p.roundPts = pts; p.points += pts; p.survived++; table.push({ id, place, pts }); }
      place += g.length;
    }
    for (const p of inRound) p.q = !p.out;
    r.result = { q: inRound.filter(p => !p.out).map(p => p.id), out: [...r.outs], table };
    if (this.roundNo >= this.plan.length) return this.finishPoints();
    this.phase = 'results';
    this.deadline = now + RESULTS_MS;
  }
  finishPoints() {
    const now = this.clock();
    const list = Object.values(this.players).filter(p => p.survived > 0 || p.points > 0).sort((a, b) => b.points - a.points);
    const standings = [];
    list.forEach((p, i) => standings.push({ id: p.id, name: p.name, place: i && p.points === list[i - 1].points ? standings[i - 1].place : i + 1, score: p.points }));
    let winners = standings.filter(s => s.place === 1).map(s => s.id);
    const last = this.round && this.round.result;
    this.result = { id: `${this.id}:${this.gameNo}`, standings, winners, played: this.roundNo, at: now, points: true, lastRound: last ? last.table : null };
    if (this.squads) {
      const ts = this.tscore();
      const rows = this.teams.list.map(t => ({ team: t, score: ts[t.i] })).sort((a, b) => b.score - a.score);
      this.squadResult(rows, id => this.players[id].points);
      winners = this.result.winners;
    }
    for (const p of Object.values(this.players)) { p.inRound = false; p.alive = false; }
    if (winners.length) this.say(`👑 ${winners.map(id => this.players[id].name).join(' & ')} wins Party Royale with ${list[0].points} points!`, 'round');
    this.phase = 'final';
    this.deadline = 0;
  }

  finish(winnerIds) {
    const now = this.clock();
    const winners = winnerIds.filter(id => this.players[id]);
    const standings = [];
    for (const id of winners) { const p = this.players[id]; standings.push({ id, name: p.name, place: 1, score: p.survived + 1 }); }
    let place = winners.length + 1;
    for (const id of [...this.elim].reverse()) {
      const p = this.players[id];
      if (!p || winners.includes(id) || standings.some(s => s.id === id)) continue;
      standings.push({ id, name: p.name, place: place++, score: p.survived, outRound: p.outRound || null, outMode: p.outRound ? this.plan[p.outRound - 1] : null });
    }
    this.result = { id: `${this.id}:${this.gameNo}`, standings, winners, played: this.roundNo, at: now };
    if (this.squads) {
      // the winning squad first, then squads by when their last member went out
      const lastOut = {};
      this.elim.forEach((id, k) => { const i = this.teams.of[id]; if (i != null) lastOut[i] = k; });
      const champ = new Set(winners.map(id => this.teams.of[id]));
      const rows = this.teams.list.map(t => ({ team: t, score: champ.has(t.i) ? 1e6 : (lastOut[t.i] ?? -1) + 2 })).sort((a, b) => b.score - a.score);
      this.squadResult(rows, id => this.players[id].survived + (champ.has(this.teams.of[id]) ? 1 : 0));
      for (const t of this.result.teams) t.score = this.teams.list.find(x => x.i === t.i).members.reduce((a, id) => a + (this.players[id] ? this.players[id].survived : 0), 0);
      winners.length = 0; winners.push(...this.result.winners);
    }
    for (const p of Object.values(this.players)) { p.inRound = false; p.alive = false; }
    if (this.squads && this.result.teams[0] && winners.length) this.say(`👑 ${this.result.teams.filter(t => t.place === 1).map(t => t.name).join(' & ')} win Party Royale!`, 'round');
    else if (winners.length) this.say(`👑 ${winners.map(id => this.players[id].name).join(' & ')} wins Party Royale!`, 'round');
    this.phase = 'final';
    this.deadline = 0;
  }

  tscore() { return this.teams.scores(id => (this.players[id] ? this.players[id].points || 0 : null)); }
  // squads: every member shares the squad's place; each keeps their own score for the Hall of Fame
  squadResult(rows, own) {
    const tr = this.teams.playerResult(this.result.id, rows, id => this.players[id]?.name || '?');
    const placeOf = Object.fromEntries(tr.standings.map(x => [x.id, x.place]));
    const ids = new Set([...this.result.standings.map(s => s.id), ...tr.standings.map(s => s.id)]);
    this.result.standings = [...ids].filter(id => this.players[id]).map(id => {
      const old = this.result.standings.find(s => s.id === id) || {};
      return { ...old, id, name: this.players[id].name, place: placeOf[id] ?? rows.length + 1, score: own(id) };
    }).sort((a, b) => a.place - b.place || b.score - a.score);
    this.result.winners = tr.winners;
    this.result.teams = tr.teams;
  }

  // ----- mode logic -----
  newWave(now) {
    const r = this.round, act = this.active();
    const need = act.length - r.keep;
    if (need <= 0) return;
    const n = Math.max(1, Math.min(need, Math.round(act.length / 4)));
    for (const p of shuffle(act).slice(0, n)) { p.bomb = true; p.passReady = now + 400; }
    r.wave++;
    r.fuseAt = Math.min(r.endAt, now + (r.wave === 1 ? 22000 : 16000));
    r.waveOn = true;
    this.say(`💣 ${n} bomb${n > 1 ? 's' : ''} lit!`, 'info');
  }
  newCycle(now) {
    const r = this.round, n = r.cyc ? r.cyc.n + 1 : 1;
    const target = RS.SYMBOLS[crypto.randomInt(RS.SYMBOLS.length)];
    const others = RS.SYMBOLS.filter(s => s !== target);
    const k = Math.max(2, 8 - n);
    const cells = shuffle([...Array(RS.GRID * RS.GRID).keys()]);
    const grid = new Array(RS.GRID * RS.GRID);
    cells.forEach((c, i) => { grid[c] = i < k ? target : others[crypto.randomInt(others.length)]; });
    const warn = Math.max(2200, 5600 - n * 450);
    r.cyc = { n, target, grid, showAt: now, dropAt: now + warn, backAt: now + warn + 1800, nextAt: now + warn + 2800 };
  }

  step(now) {
    const r = this.round;
    let changed = false;
    const before = this.feedN;
    // the bots take their turn, then anyone whose reports stopped coming has left
    for (const p of this.active()) if (p.bot) Bots.botStep(this, p, now);
    for (const p of this.active()) if (now - p.posAt > LEFT_MS) this.eliminate(p, 'left');

    if (r.mode === 'lights') {
      const L = RS.lightAt(r.lay.sched, now - r.t0);
      for (const p of this.active()) {
        if (L.s === 'r' && now - r.t0 - L.start > RED_GRACE) {
          if (!p.ref) p.ref = { x: p.x, y: p.y };
          else if (Math.hypot(p.x - p.ref.x, p.y - p.ref.y) > 12 || p.z > 3) this.eliminate(p, 'moved on red');
        } else p.ref = null;
        if (!p.out && p.x >= r.lay.finish) this.qualify(p);
      }
    } else if (r.mode === 'obstacle') {
      for (const p of this.active()) if (p.x >= r.lay.finish) this.qualify(p);
    } else if (r.mode === 'bomb') {
      if (r.waveOn && now >= r.fuseAt) {
        for (const p of this.active()) if (p.bomb) this.eliminate(p, 'blew up');
        r.waveOn = false; r.nextWave = now + 2600; changed = true;
      } else if (r.waveOn) {
        const act = this.active();
        for (const h of act) {
          if (!h.bomb || now < h.passReady) continue;
          const o = act.find(o => !o.bomb && Math.hypot(o.x - h.x, o.y - h.y) < RS.R * 2 + 8);
          if (o) { h.bomb = false; o.bomb = true; o.passReady = now + 700; this.fx.push({ k: 'pass', x: Math.round(o.x), y: Math.round(o.y) }); }
        }
      } else if (now >= r.nextWave && this.active().length > r.keep) { this.newWave(now); changed = true; }
    } else if (r.mode === 'tiles') {
      for (const p of this.active()) {
        if (!this.grounded(p, now)) continue;
        const h = RS.hexAt(p.x, p.y), L = r.fall[p.layer];
        if (h >= 0 && L[h] === 0) { L[h] = now + TILE_DELAY; this.tileEv.push([p.layer, h, L[h]]); }
        else if (h < 0 || now >= L[h]) {
          if (p.layer === 1) { p.layer = 0; p.airSince = 0; this.fx.push({ k: 'drop', x: Math.round(p.x), y: Math.round(p.y), id: this.pub(p.id) }); }
          else this.eliminate(p, 'fell');
        }
      }
    } else if (r.mode === 'safe') {
      const c = r.cyc;
      if (now >= c.dropAt && now < c.backAt) {
        for (const p of this.active()) {
          if (!this.grounded(p, now)) continue;
          const cell = RS.cellAt(p.x, p.y);
          if (cell < 0 || c.grid[cell] !== c.target) this.eliminate(p, 'fell');
        }
      } else if (now >= c.nextAt && this.active().length > r.keep && c.n < 12) { this.newCycle(now); changed = true; }
      else if (now >= c.nextAt) return this.endRound(), true;
    } else if (r.mode === 'glass') {
      const G = r.glass;
      for (const p of this.active()) {
        if (p.x >= r.lay.finish) { this.qualify(p); continue; }
        if (!this.grounded(p, now)) continue;
        const at = RS.glassAt(p.x, p.y);
        if (at === 'land') continue;
        if (!at) { this.backToStart(p, now, 'fall', `${p.name} slipped into the gap`); changed = true; continue; }
        const [row, lane] = at, key = row * 2 + lane;
        if (G.safe[row] !== lane) {
          if (!G.broken.includes(key)) G.broken.push(key);
          this.fx.push({ k: 'glass', x: Math.round(p.x), y: Math.round(p.y), id: this.pub(p.id) });
          this.backToStart(p, now, null, `${p.name} fell through the glass`);
          changed = true;
        } else if (!G.proven.includes(key)) { G.proven.push(key); changed = true; }
      }
    } else if (r.mode === 'jump') {
      const t = now - r.t0, J = RS.JUMP, prev = RS.jumpBars(r.prevT), cur = RS.jumpBars(t);
      for (const p of this.active()) {
        if (p.z > 8) p.lastAir = now;
        const d = Math.hypot(p.x - J.cx, p.y - J.cy);
        if (d > J.r + 6 && this.grounded(p, now)) { this.eliminate(p, 'fell off'); continue; }
        if (d < J.hub + RS.R || d > J.len + RS.R || now - (p.lastAir || 0) < 160) continue;
        const ang = Math.atan2(p.y - J.cy, p.x - J.cx), pad = (RS.R + 2) / d;
        cur.forEach(([a1, deadly], i) => {
          if (!deadly || !prev[i]) return;
          // did the bar sweep across this player since the last check?
          const a0 = prev[i][0];
          const rel = x => ((x - a0) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          if (rel(ang + pad) <= rel(a1) + pad * 2 && a1 - a0 < Math.PI) { if (!p.out) this.eliminate(p, 'got swept'); }
        });
      }
      r.prevT = t;
    } else if (r.mode === 'hill') {
      const z = RS.hillAt(r.seed, now - r.t0), dt = Math.min(500, now - r.lastStep);
      const inside = this.active().filter(p => Math.hypot(p.x - z.x, p.y - z.y) < z.r);
      for (const p of inside) {
        p.prog += inside.length > 1 ? dt / 2 : dt;
        if (p.prog >= RS.HILL.goal) { p.prog = RS.HILL.goal; this.qualify(p); }
      }
    } else if (r.mode === 'coins') {
      for (const p of this.active()) {
        if (p.z > 30) continue;
        const i = r.coins.findIndex(c => Math.hypot(c.x - p.x, c.y - p.y) < RS.COIN.reach);
        if (i < 0) continue;
        const [c] = r.coins.splice(i, 1);
        p.prog++;
        this.fx.push({ k: 'coin', x: c.x, y: c.y, id: this.pub(p.id) });
        this.addCoin();
        if (p.prog >= RS.COIN.goal) this.qualify(p);
      }
    } else if (r.mode === 'meteor') {
      const t = now - r.t0, M = r.lay.meteors;
      while (r.metI < M.length && M[r.metI][0] <= t) {
        const [, x, y, rad] = M[r.metI++];
        this.fx.push({ k: 'meteor', x, y, r: rad });
        for (const p of this.active()) if (Math.hypot(p.x - x, p.y - y) < rad + RS.R * 0.4) this.eliminate(p, 'got squashed by a meteor');
      }
    } else if (r.mode === 'run') {
      const wall = RS.runWall(now - r.t0), T = r.lay.track;
      for (const p of this.active()) {
        if (p.x < wall + RS.R) this.eliminate(p, 'got caught by the wall');
        else if (this.grounded(p, now) && RS.runPit(T, p.x, p.y)) this.eliminate(p, 'fell in a pit');
      }
    } else if (r.mode === 'bowl') {
      const t = now - r.t0;
      for (const b of r.lay.balls) {
        if (b.t > t) break;
        const at = RS.bowlAt(b, t);
        if (!at) continue;
        for (const p of this.active()) if (Math.hypot(p.x - at.x, p.y - at.y) < b.r + RS.R - 4 && !(b.r < 50 && p.z > 24)) this.eliminate(p, 'got bowled over');
      }
    } else if (r.mode === 'avalanche') {
      const t = now - r.t0;
      for (const o of r.lay.rocks) {
        if (o.t > t) break;
        const at = RS.avaAt(o, t);
        if (!at) continue;
        for (const p of this.active()) {
          if (o.log) { if (p.z < 18 && p.x > at.x - RS.R && p.x < at.x + o.w + RS.R && Math.abs(p.y - at.y) < o.r + RS.R - 4) this.eliminate(p, 'was flattened by a log'); }
          else if (Math.hypot(p.x - at.x, p.y - at.y) < o.r + RS.R - 4) this.eliminate(p, 'was hit by a boulder');
        }
      }
      for (const p of this.active()) if (this.grounded(p, now) && p.y > RS.AVA.snow) this.eliminate(p, 'was buried in the snow');
    } else if (r.mode === 'hook') {
      const pit = RS.hookPit(now - r.t0), H = RS.HOOK;
      for (const p of this.active()) {
        if (!this.grounded(p, now)) continue;
        const d = Math.hypot(p.x - H.cx, p.y - H.cy);
        if (d < pit - 6) this.eliminate(p, 'fell in the lava');
        else if (d > H.r + 6) this.eliminate(p, 'fell off');
      }
    } else if (r.mode === 'pixel') {
      const X = r.pix;
      if (!X.revealed && now >= X.revealAt) {
        X.revealed = true; X.ver++;
        const q = X.qs[X.i];
        let right = 0;
        for (const [id, l] of Object.entries(X.locks)) {
          const p = this.players[id];
          if (!p || !this.isActive(p) || l.pad !== q.ans) continue;
          p.prog += RS.pixelScore(l.t); p.pixT += l.t; right++;
        }
        this.say(`🔍 It was ${q.opts[q.ans]}! ${right ? `${right} got it right` : 'Nobody got it'}`, 'info');
      } else if (now >= X.nextAt) {
        if (X.i + 1 < X.qs.length) { X.i++; this.pixelTimes(now); }
        else {
          // all pictures done: the best detectives go through, faster total answers win ties
          const best = this.active().sort((a, b) => b.prog - a.prog || a.pixT - b.pixT);
          for (const p of best) this.qualify(p);
          this.endRound();
          return true;
        }
      }
      // locks made by players between steps count too
      if (X.ver !== X.sent) { X.sent = X.ver; changed = true; }
    } else if (r.mode === 'virus') {
      const V = RS.VIRUS, act = this.active();
      // cured everyone? the virus mutates and jumps to someone new a few seconds later
      if (!act.some(p => p.inf) && act.length > 1) {
        if (!r.mutateAt) r.mutateAt = now + 3000;
        else if (now >= r.mutateAt) {
          const p = act[crypto.randomInt(act.length)];
          p.inf = true; p.infAt = now; p.cure = false; p.passReady = now + 1500; r.mutateAt = 0;
          this.fx.push({ k: 'infect', x: Math.round(p.x), y: Math.round(p.y), id: this.pub(p.id) });
          this.say(`🧬 The virus mutated! ${p.name} is infected`, 'info');
          changed = true;
        }
      } else r.mutateAt = 0;
      if (now >= r.nextCure && r.coins.length < V.maxCures) { this.addCure(); r.nextCure = now + V.every; changed = true; }
      for (const p of act) {
        if (p.inf || p.cure || p.z > 30) continue;
        const i = r.coins.findIndex(c => Math.hypot(c.x - p.x, c.y - p.y) < V.cureReach);
        if (i < 0) continue;
        const [c] = r.coins.splice(i, 1);
        p.cure = true;
        this.fx.push({ k: 'cure', x: c.x, y: c.y, id: this.pub(p.id) });
      }
      for (const h of act) {
        if (!h.inf || now < h.passReady) continue;
        const o = act.find(o => !o.inf && now >= o.passReady && Math.hypot(o.x - h.x, o.y - h.y) < RS.R * 2 + 8);
        if (!o) continue;
        if (o.cure) {
          o.cure = false; h.inf = false; h.passReady = o.passReady = now + 1200;
          this.fx.push({ k: 'healed', x: Math.round(h.x), y: Math.round(h.y), id: this.pub(h.id) });
          this.say(`💉 ${o.name} cured ${h.name}`, 'q');
        } else {
          o.inf = true; o.infAt = now; o.passReady = now + 900;
          this.fx.push({ k: 'infect', x: Math.round(o.x), y: Math.round(o.y), id: this.pub(o.id) });
          this.say(`🦠 ${h.name} infected ${o.name}`, 'info');
        }
        changed = true;
      }
    } else if (r.mode === 'arena') {
      const rad = RS.arenaRadius(now - r.t0);
      for (const p of this.active()) if (this.grounded(p, now) && Math.hypot(p.x - RS.ACX, p.y - RS.ACY) > rad + 4) this.eliminate(p, 'fell off');
    }

    r.lastStep = now;
    const left = this.active().length, kind = RS.MODES[r.mode].kind;
    const done = kind === 'race' ? (r.order.length >= r.keep || left === 0)
      : kind === 'final' ? (this.squads ? this.squadsLeft(this.active()) <= 1 : left <= 1)
      : r.mode === 'virus' ? !this.active().some(p => !p.inf)
      : left <= r.keep && !(r.mode === 'bomb' && r.waveOn);
    if (done || now >= r.endAt) {
      // whoever is still infected is out, earliest infected first; if too few survived, the last ones infected are spared
      if (r.mode === 'virus') {
        const sick = this.active().filter(p => p.inf).sort((a, b) => b.infAt - a.infAt);
        const spare = this.points ? 0 : Math.max(0, r.keep - (this.active().length - sick.length));
        for (const p of sick.slice(0, spare)) { p.inf = false; this.say(`🍀 ${p.name} caught it last and is spared`, 'q'); }
        for (const p of sick.slice(spare).reverse()) this.eliminate(p, 'was still infected');
      }
      if (r.mode === 'bomb' && r.waveOn && now >= r.endAt) for (const p of this.active()) if (p.bomb) this.eliminate(p, 'blew up');
      this.endRound();
      return true;
    }
    return changed || this.feedN !== before;
  }

  tick() {
    const now = this.clock();
    if (this.phase === 'intro' && now >= this.deadline) { this.phase = 'countdown'; this.deadline = now + COUNT_MS; return true; }
    if (this.phase === 'countdown' && now >= this.deadline) { this.startPlay(now); return true; }
    if (this.phase === 'play') return this.step(now);
    if (this.phase === 'results' && now >= this.deadline) {
      if (this.roundNo < this.plan.length) this.beginRound(this.roundNo + 1);
      else this.finish(this.alivePlayers().map(p => p.id));
      return true;
    }
    return false;
  }

  // [tag, x, y, z, facing*100, flags, progress]: flags 1 bomb, 2 out, 4 qualified, 8 lower floor;
  // progress is tenths of a second in the zone (hill) or coins held (coins)
  positions() {
    return Object.values(this.players).filter(p => p.inRound).map(p => [this.pub(p.id), Math.round(p.x), Math.round(p.y), Math.round(p.z), Math.round(p.f * 100),
      (p.bomb || p.inf ? 1 : 0) | (p.out ? 2 : 0) | (p.q ? 4 : 0) | (p.layer === 0 ? 8 : 0) | (p.cure ? 16 : 0),
      this.round && this.round.mode === 'hill' ? Math.floor((p.prog || 0) / 100) : (p.prog || 0)]);
  }
  // extra live data that rides along with the positions
  posExtra() {
    const r = this.round;
    if (r && (r.mode === 'coins' || r.mode === 'virus') && r.coins && this.phase === 'play') return { c: r.coins.map(c => [c.id, c.x, c.y]) };
    return null;
  }

  // the current picture and the four answers; which one is right only once it is revealed
  pixView(id) {
    const X = this.round.pix, q = X.qs[X.i], mine = X.locks[id];
    const counts = [0, 0, 0, 0];
    if (X.revealed) for (const l of Object.values(X.locks)) counts[l.pad]++;
    return { i: X.i, n: X.qs.length, pic: q.pic, opts: q.opts, askAt: X.askAt, revealAt: X.revealAt, nextAt: X.nextAt, locked: Object.keys(X.locks).length,
      ans: X.revealed ? q.ans : null, counts: X.revealed ? counts : null, mine: mine ? mine.pad : null, gain: X.revealed && mine && mine.pad === q.ans ? RS.pixelScore(mine.t) : null };
  }

  viewFor(id) {
    const P = x => this.pub(x), me = this.players[id], r = this.round;
    const v = {
      kind: 'royale', type: 'royale', id: this.id, phase: this.phase, isHost: id === this.hostId, settings: this.settings,
      serverTime: this.clock(), deadline: this.deadline || null, plan: this.plan, roundNo: this.roundNo, points: this.points,
      modes: RS.MODES, playlists: RS.PLAYLISTS, startCount: this.startCount || 0,
      players: Object.values(this.players).map(p => ({ id: P(p.id), bot: !!p.bot, name: p.name, connected: p.connected, color: p.color, hat: p.hat, hero: p.hero, skin: p.skin, alive: p.alive, inRound: p.inRound, out: p.out, q: p.q, survived: p.survived, points: p.points || 0, roundPts: p.roundPts || 0 })),
      feed: this.feed,
      teams: this.teamsView(id, x => this.players[x]?.name || '?'),
      tscore: this.squads && this.points ? this.tscore() : null,
    };
    if (r && this.phase !== 'lobby' && this.phase !== 'final') {
      v.round = { n: r.n, mode: r.mode, seed: r.seed, keep: r.keep, startCount: r.startCount, t0: r.t0, endAt: r.endAt, qualified: r.order.length,
        left: this.active().length, fuseAt: r.waveOn ? r.fuseAt : 0, wave: r.wave, cyc: r.cyc, fall: r.fall,
        glass: r.glass ? { broken: r.glass.broken, proven: r.glass.proven } : null,
        pix: r.pix ? this.pixView(id) : null,
        result: r.result ? { q: r.result.q.map(P), out: r.result.out.map(P), table: r.result.table ? r.result.table.map(x => ({ ...x, id: P(x.id) })) : null } : null };
    }
    if (me) v.me = { id: P(id), name: me.name, color: me.color, hat: me.hat, hero: me.hero, skin: me.skin, alive: me.alive, inRound: me.inRound, out: me.out, q: me.q, layer: me.layer, points: me.points || 0,
      spawn: { n: me.spawnN, x: me.x, y: me.y } };
    if (this.result) v.result = { ...this.result, lastRound: undefined, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id), color: this.players[s.id] ? this.players[s.id].color : null })),
      teams: this.result.teams && this.result.teams.map(t => ({ ...t, members: t.members.map(P) })) };
    return v;
  }
}

Object.assign(RoyaleGame.prototype, TeamModeMixin);
module.exports = { RoyaleGame, RS, INTRO_MS, COUNT_MS, RESULTS_MS, TILE_DELAY };
