// Haste Casino server: one always-running Node process (e.g. a Render Web Service).
// Holds tables in memory and pushes each player their own view over Socket.IO.
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Game } = require('./game');
const { BankTable, GAMES } = require('./lib/bank');
const { PARLOR_TITLES, Rankings, TIERS, QUIZ_TITLES, RACE_TITLES, BINGO_TITLES, SKETCH_TITLES, ROYALE_TITLES } = require('./lib/rankings');
const { BingoGame } = require('./lib/bingo');
const { SketchGame } = require('./lib/sketch');
const { QuizGame } = require('./lib/quiz');
const { RaceTable } = require('./lib/race');
const { RoyaleGame } = require('./lib/royale');
const { CoopGame } = require('./lib/coop');
const { CoilGame } = require('./lib/coil');
const { ParlorGame, MODES: PARLOR_MODES, makeParlor } = require('./lib/parlor');
require('./lib/teamgames');
require('./lib/bot-brains'); // bots for the games without their own // adds the team games to the party game list
const { DiceGame } = require('./lib/dice');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 3e6 }); // room for quiz pictures
const games = new Map();
const lastActivity = new Map();
const rankedRound = new Map();
const rankings = new Rankings(process.env.RANKINGS_FILE || path.join(__dirname, 'data', 'rankings.json'));

app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const toInt = v => Math.floor(Number(v));
const pos = (v, d) => { const n = toInt(v); return n > 0 && n < 1e7 ? n : d; };
function cleanName(n) {
  return (String(n || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16)) || 'Player';
}
const isBank = g => g instanceof BankTable;
const isQuiz = g => g instanceof QuizGame;
const isRace = g => g instanceof RaceTable;
const isBingo = g => g instanceof BingoGame;
const isSketch = g => g instanceof SketchGame;
// Party games: up to 30 players, public player tags, results go to a Hall of Fame.
const isRoyale = g => g instanceof RoyaleGame;
const isParlor = g => g instanceof ParlorGame;
const isDice = g => g instanceof DiceGame;
const isCoop = g => g instanceof CoopGame;
const isCoil = g => g instanceof CoilGame;
const CS_LEVELS = require('./public/coop-shared.js').LEVELS;
const isParty = g => isQuiz(g) || isRace(g) || isBingo(g) || isSketch(g) || isRoyale(g) || isParlor(g) || isDice(g) || isCoop(g) || isCoil(g);
const PAGES = { quiz: 'quiz.html', race: 'race.html', bingo: 'bingo.html', sketch: 'sketch.html', royale: 'royale.html', dice: 'dice.html', coop: 'coop.html', coil: 'coil.html',
  ...Object.fromEntries(Object.keys(PARLOR_MODES).map(k => [k, 'parlor.html'])) };

app.post('/api/create', (req, res) => {
  const { hostId, type = 'holdem', dealer } = req.body || {};
  if (typeof hostId !== 'string' || hostId.length < 8 || hostId.length > 64) return res.status(400).json({ error: 'bad host id' });
  const id = crypto.randomBytes(8).toString('base64url');
  let g;
  if (type === 'holdem') {
    const { sb, bb, startingStack } = req.body;
    const s = pos(sb, 1), b = Math.max(pos(bb, 2), s);
    g = new Game(id, hostId, { sb: s, bb: b, startingStack: pos(startingStack, b * 100), dealer });
  } else if (GAMES[type]) {
    const { minBet, maxBet, startingStack } = req.body;
    const mb = pos(minBet, 10);
    g = new BankTable(id, hostId, type, { minBet: mb, maxBet: Math.max(pos(maxBet, mb * 50), mb), startingStack: pos(startingStack, mb * 100), dealer });
    g.say('Welcome! Take a seat and place your bets.');
  } else if (type === 'race') {
    g = new RaceTable(id, hostId, { course: req.body.course, place: req.body.place, rounds: req.body.rounds });
  } else if (type === 'bingo') {
    g = new BingoGame(id, hostId, { pattern: req.body.pattern, speed: req.body.speed, rounds: req.body.rounds, dealer });
  } else if (type === 'sketch') {
    g = new SketchGame(id, hostId, {});
  } else if (type === 'royale') {
    g = new RoyaleGame(id, hostId, { length: req.body.length, order: req.body.order });
  } else if (PARLOR_MODES[type]) {
    g = makeParlor(type, id, hostId);
  } else if (type === 'coil') {
    g = new CoilGame(id, hostId);
  } else if (type === 'coop') {
    g = new CoopGame(id, hostId);
  } else if (type === 'dice') {
    g = new DiceGame(id, hostId, { dealer });
  } else if (type === 'quiz') {
    g = new QuizGame(id, hostId, { title: req.body.title });
  } else return res.status(400).json({ error: 'unknown game' });
  games.set(id, g);
  lastActivity.set(id, Date.now());
  res.json({ id });
});

app.get('/api/leaderboard', (req, res) => res.json({ players: rankings.leaderboard(100), tiers: TIERS, quiz: rankings.quizLeaderboard(100), quizTitles: QUIZ_TITLES, race: rankings.raceLeaderboard(100), raceTitles: RACE_TITLES,
  bingo: rankings.partyLeaderboard('bingo', 100), bingoTitles: BINGO_TITLES, sketch: rankings.partyLeaderboard('sketch', 100), sketchTitles: SKETCH_TITLES,
  royale: rankings.partyLeaderboard('royale', 100), royaleTitles: ROYALE_TITLES,
  ...Object.fromEntries(Object.keys(PARLOR_TITLES).flatMap(k => [[k, rankings.partyLeaderboard(k, 100)], [k + 'Titles', PARLOR_TITLES[k]]])), coop: rankings.coopLeaderboard(50, CS_LEVELS.length), coopLevels: rankings.coopLevelRecords(CS_LEVELS.map(l => l.key)), coopPlayers: rankings.coopPlayers(100, CS_LEVELS.length), coopTitles: PARLOR_TITLES.coop, coopLevelNames: CS_LEVELS.map(l => l.name) }));
app.get('/api/rank/:id', (req, res) => res.json(rankings.badge(String(req.params.id))));
app.get('/game/:id', (req, res) => {
  const g = games.get(req.params.id);
  res.sendFile(path.join(__dirname, 'public', g && isBank(g) ? 'casino.html' : g && isParty(g) ? PAGES[g.type] : 'table.html'));
});
app.get('/api/quiz/:id/info', (req, res) => {
  const g = games.get(req.params.id);
  if (!g || !isParty(g)) return res.status(404).json({ error: 'not found' });
  const p = String(req.query.p || '');
  res.json({ type: g.type, title: g.title || { race: 'Hero Dash', bingo: 'Bingo Hall', sketch: 'Sketch Clash', royale: 'Party Royale', coop: 'Better Together', coil: 'Coil Clash' }[g.type], isHost: p === g.hostId, joined: !!g.players[p], count: Object.keys(g.players).length, max: g.settings.maxPlayers, phase: g.phase });
});
// Quiz pictures. The random picture id is only sent out once its question is shown.
app.get('/quiz-img/:gid/:img', (req, res) => {
  const g = games.get(req.params.gid);
  const im = g && isQuiz(g) && g.images.get(req.params.img);
  if (!im) return res.status(404).end();
  res.set({ 'Content-Type': im.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(im.buf);
});
// Caption It: the host's own pictures
app.get('/parlor-img/:gid/:img', (req, res) => {
  const g = games.get(req.params.gid);
  const im = g && g.images instanceof Map && isParlor(g) && g.images.get(req.params.img);
  if (!im) return res.status(404).end();
  res.set({ 'Content-Type': im.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(im.buf);
});
// a poker player's own seat picture (served by seat; the version in the URL busts the cache when it changes)
app.get('/seat-photo/:gid/:seat', (req, res) => {
  const g = games.get(req.params.gid);
  const ph = g && typeof g.photoOf === 'function' ? g.photoOf(toInt(req.params.seat)) : null;
  if (!ph) return res.status(404).end();
  res.set({ 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(ph.buf);
});
app.get('/leaderboard', (req, res) => res.sendFile(path.join(__dirname, 'public', 'leaderboard.html')));
app.get('/dota2', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dota2.html')));
app.get('/healthz', (req, res) => res.send('ok'));

// Apply ranking changes once per settled round.
function rank(g) {
  if (!g.settled || rankedRound.get(g.id) === g.settled.id) return;
  rankedRound.set(g.id, g.settled.id);
  rankings.apply(g.id, g.type || 'holdem', g.settled);
}

// Sketch Clash: a drawing goes to everyone, or in team mode only to the artist's team (and anyone not on a team).
function skSend(g, from, ev, data, skip) {
  if (!g.teamPlay) { if (skip) io.sockets.sockets.get(skip)?.to(g.id).emit(ev, data); else io.to(g.id).emit(ev, data); return; }
  const room = io.sockets.adapter.rooms.get(g.id);
  if (!room) return;
  const team = g.teams.of[from], first = g.teams.list[0] && g.teams.list[0].i;
  for (const sid of room) {
    if (sid === skip) continue;
    const sock = io.sockets.sockets.get(sid), t = sock && g.teams.of[sock.data.playerId];
    if (sock && (t ?? first) === team) sock.emit(ev, data);
  }
}

function broadcast(g) {
  rank(g);
  lastActivity.set(g.id, Date.now());
  const room = io.sockets.adapter.rooms.get(g.id);
  if (!room) return;
  if (isParty(g)) {
    // Record a finished game once, then show everyone's all-time title on the results screen.
    const kind = g.type;
    if (g.result && rankedRound.get(g.id) !== g.result.id) {
      rankedRound.set(g.id, g.result.id);
      const ranked = g.rankedResult ? g.rankedResult() : g.result; // bots never go into the Hall of Fame
      g.promoted = rankings.applyParty(kind, ranked) || {};
      g.counted = ranked.standings.length >= 2;
    }
    let badges = null;
    if ((g.phase === 'final' || g.phase === 'results') && g.result) {
      badges = {};
      for (const st of g.result.standings) if (!String(st.id).startsWith('bot:')) badges[g.pub(st.id)] = { ...rankings.partyBadge(kind, st.id), promoted: (g.promoted || {})[st.id] || null };
    }
    for (const sid of room) {
      const sock = io.sockets.sockets.get(sid);
      if (!sock) continue;
      const v = g.viewFor(sock.data.playerId);
      if (badges) { v.badges = badges; v.counted = g.counted; }
      if (g.brain) v.botInfo = g.botsInfo();
      sock.emit('state', v);
    }
    return;
  }
  const lc = rankings.lastChanges.get(g.id) || null;
  for (const sid of room) {
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    const v = g.viewFor(sock.data.playerId);
    for (const s of v.seats) if (s) s.rank = rankings.badge(s.id);
    v.myRank = rankings.badge(sock.data.playerId);
    v.rankChanges = lc;
    sock.emit('state', v);
  }
}

// Run due timers (turn clocks, dealing, dealer draws, pauses) for every table.
setInterval(() => { for (const g of games.values()) if (!(isCoil(g) && g.phase === 'play') && g.tick()) broadcast(g); }, 200);
// Stream racers' positions while a race runs (volatile: a dropped update is simply replaced by the next).
setInterval(() => {
  for (const g of games.values()) {
    if (!isRace(g) || (g.phase !== 'race' && g.phase !== 'countdown')) continue;
    if (g.tick()) broadcast(g);
    io.to(g.id).volatile.emit('race:pos', { t: g.clock(), p: g.positions() });
  }
  // Party Royale: positions, knockbacks, dropping tiles and effects
  for (const g of games.values()) {
    if (!isRoyale(g) || g.phase === 'lobby' || g.phase === 'final') continue;
    if (g.tick()) broadcast(g);
    if (g.phase !== 'lobby' && g.phase !== 'final') io.to(g.id).volatile.emit('ry:p', { t: g.clock(), p: g.positions(), ...(g.posExtra() || {}) });
    if (g.knocks.length) { io.to(g.id).emit('ry:knock', g.knocks); g.knocks = []; }
    if (g.tileEv.length) { io.to(g.id).emit('ry:tiles', g.tileEv); g.tileEv = []; }
    if (g.fx.length) { io.to(g.id).emit('ry:fx', g.fx); g.fx = []; }
  }
  // Better Together: the world (crates, gates, floors, ink) and both characters, ten times a second
  for (const g of games.values()) {
    if (!isCoop(g) || g.phase !== 'play') continue;
    if (g.tick()) broadcast(g);
    if (g.phase !== 'play') { coopEvents(g); continue; }
    // each player gets the duo they play in (or watch)
    const snaps = g.snapshots(), room = io.sockets.adapter.rooms.get(g.id);
    for (const sid of room || []) {
      const sock = io.sockets.sockets.get(sid), k = sock && g.watchOf(sock.data.playerId);
      if (k != null && snaps[k]) sock.volatile.emit('co:s', snaps[k]);
    }
    coopEvents(g);
  }
}, 100);
// Coil Clash: the arena moves 20 times a second; each browser gets what's near its coil 10 times a second
let coilFrame = 0;
setInterval(() => {
  coilFrame++;
  for (const g of games.values()) {
    if (!isCoil(g) || g.phase !== 'play') continue;
    if (g.tick()) broadcast(g);
    if (g.events.length) { io.to(g.id).emit('cl:ev', g.events); g.events = []; }
    if (g.phase !== 'play') continue;
    if (coilFrame % 2) continue;
    for (const sid of io.sockets.adapter.rooms.get(g.id) || []) {
      const sock = io.sockets.sockets.get(sid);
      if (sock) sock.volatile.emit('cl:s', g.snapshotFor(sock.data.playerId, sock.data.vw, sock.data.vh));
    }
    // the race board changes all the time: refresh it twice a second
    if (coilFrame % 10 === 0) broadcast(g);
  }
}, 50);
// in-race events go to whoever is looking at that duo
function coopEvents(g) {
  if (!g.events.length) return;
  const list = g.events; g.events = [];
  const room = io.sockets.adapter.rooms.get(g.id);
  for (const sid of room || []) {
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    const k = g.watchOf(sock.data.playerId), mine = list.filter(e => e.duo == null || e.duo === k);
    if (mine.length) sock.emit('co:ev', mine);
  }
}

io.on('connection', socket => {
  let game = null;
  const pid = () => socket.data.playerId;
  // Apply a change, run anything now due, and push the new state to the table.
  const run = fn => {
    if (!game) return;
    let err;
    try { err = fn(game); } catch (e) { console.error('handler error:', e.message); err = 'Something went wrong'; }
    if (err) socket.emit('toast', err);
    game.tick();
    broadcast(game);
  };
  const host = fn => g => (g.hostId === pid() ? fn(g) : 'Only the host can do that');

  socket.on('join', ({ gameId, playerId, name } = {}) => {
    const g = games.get(gameId);
    if (!g) return socket.emit('notfound');
    if (typeof playerId !== 'string' || playerId.length < 8 || playerId.length > 64) return;
    game = g;
    socket.data.playerId = playerId;
    socket.join(g.id);
    run(g => g.join(playerId, cleanName(name)));
  });

  socket.on('setName', name => run(g => {
    if (isQuiz(g)) return g.rename(pid(), cleanName(name));
    if (isParty(g)) { const p = g.players[pid()]; if (p) p.name = cleanName(name); return null; }
    const p = g.players[pid()];
    if (p) { p.name = cleanName(name); if (g.ledger[p.id]) g.ledger[p.id].name = p.name; }
  }));
  socket.on('sit', ({ seat, buyIn } = {}) => run(g => g.sit(pid(), toInt(seat), buyIn)));
  socket.on('stand', () => run(g => g.stand(pid())));
  socket.on('photo', data => run(g => (typeof g.setPhoto === 'function' ? g.setPhoto(pid(), data) : null)));
  socket.on('watch', on => run(g => (g.setWatching ? g.setWatching(pid(), on) : null)));
  socket.on('rebuy', amt => run(g => g.rebuy(pid(), amt)));
  socket.on('sitOut', val => run(g => { g.setSittingOut(pid(), val); }));
  socket.on('show', () => run(g => { if (!isBank(g)) g.showCards(pid()); }));
  socket.on('action', ({ action, amount } = {}) => run(g => {
    const p = g.players[pid()];
    if (p) p.missedTurns = 0;
    return isBank(g) ? g.act(pid(), String(action)) : g.act(pid(), String(action), amount);
  }));
  // house games
  socket.on('bet', amount => run(g => (isBank(g) ? g.bet(pid(), amount) : null)));
  socket.on('ready', () => run(g => (isBank(g) ? g.setReady(pid()) : null)));

  // derby dash
  let lastReport = 0;
  socket.on('race:state', st => {
    if (!game || !isRace(game) || Date.now() - lastReport < 40) return;
    lastReport = Date.now();
    if (game.report(pid(), st || {}) === 'finished') { game.tick(); broadcast(game); }
  });
  socket.on('race:pickup', idx => { if (game && isRace(game) && game.pickup(pid(), idx) === 'item') broadcast(game); });
  socket.on('race:use', () => run(g => (isRace(g) ? g.use(pid()) : null)));
  socket.on('race:hit', () => { if (game && isRace(game)) { game.hit(pid()); broadcast(game); } });
  socket.on('race:look', look => run(g => (isRace(g) ? g.setLook(pid(), look || {}) : null)));
  socket.on('race:settings', st => run(g => (isRace(g) ? (pid() === g.hostId ? g.setSettings(st || {}) : 'Only the host can change this') : null)));

  // party royale
  let lastPos = 0;
  socket.on('ry:pos', d => {
    if (!game || !isRoyale(game) || Date.now() - lastPos < 35) return;
    lastPos = Date.now();
    game.move(pid(), d);
  });
  socket.on('ry:act', () => { if (game && isRoyale(game)) game.act(pid()); });
  socket.on('ry:look', look => run(g => (isRoyale(g) ? g.setLook(pid(), look || {}) : null)));
  socket.on('ry:settings', st => run(host(g => (isRoyale(g) ? g.setSettings(st || {}) : null))));
  socket.on('ry:bots', d => run(host(g => {
    if (!isRoyale(g) || !d || typeof d !== 'object') return null;
    if (typeof d.skill === 'string') g.setBotSkill(d.skill);
    if (d.clear) return g.removeBots();
    if (d.add) return g.addBots(d.add);
    return null;
  })));

  // Better Together
  let lastCoPos = 0;
  socket.on('co:pos', d => {
    if (!game || !isCoop(game) || Date.now() - lastCoPos < 30) return;
    lastCoPos = Date.now();
    game.move(pid(), d);
  });
  const coop = fn => { if (!game || !isCoop(game)) return; fn(game); coopEvents(game); };
  socket.on('co:power', () => coop(g => g.power(pid())));
  socket.on('co:die', () => coop(g => g.die(pid())));
  socket.on('co:pop', () => coop(g => g.pop(pid())));
  socket.on('co:respawn', () => coop(g => g.respawnMe(pid())));
  socket.on('co:ping', kind => coop(g => g.ping(pid(), String(kind || ''))));
  socket.on('co:role', d => run(g => (isCoop(g) ? g.setRole(pid(), String((d && d.role) || d || ''), d && d.duo) : null)));
  socket.on('cl:steer', d => { if (game && isCoil(game)) game.steer(pid(), d); });
  socket.on('cl:view', d => { if (d && typeof d === 'object') { socket.data.vw = Math.max(320, Math.min(2600, Number(d.w) || 1500)); socket.data.vh = Math.max(320, Math.min(2000, Number(d.h) || 1100)); } });
  socket.on('cl:settings', st => run(host(g => (isCoil(g) ? g.setSettings(st || {}) : null))));
  socket.on('cl:lobby', () => run(host(g => (isCoil(g) ? g.toLobby() : null))));
  socket.on('co:watch', k => run(g => (isCoop(g) ? g.setWatch(pid(), k) : null)));
  socket.on('co:shuffle', () => run(host(g => (isCoop(g) ? g.shuffle() : null))));
  socket.on('co:settings', st => run(host(g => (isCoop(g) ? g.setSettings(st || {}) : null))));
  socket.on('co:lobby', () => run(host(g => (isCoop(g) ? g.toLobby() : null))));

  // talk-and-vote games (Odd One Out, Draw & Pass, Fib Finder, Caption It, Hive Mind, Who Said That?)
  let lastAct = 0;
  socket.on('pl:act', d => {
    if (!game || !isParlor(game) || !d || typeof d !== 'object' || typeof d.a !== 'string') return;
    if (Date.now() - lastAct < 150 && d.a !== 'like') return;
    lastAct = Date.now();
    run(g => g.act(pid(), d.a, d.v));
  });
  socket.on('pl:settings', st => run(host(g => (isParlor(g) ? g.setSettings(st || {}) : null))));
  socket.on('pl:img', (dataUrl, ack) => {
    if (typeof ack !== 'function') return;
    if (!game || !isParlor(game) || typeof game.addImage !== 'function' || game.hostId !== pid()) return ack({ error: 'Only the host can add pictures' });
    ack(game.addImage(dataUrl, crypto.randomBytes(12).toString('base64url')));
    broadcast(game);
  });
  socket.on('pl:drawing', (d, ack) => {
    if (typeof ack !== 'function' || !game || !isParlor(game) || typeof game.drawing !== 'function' || !d) return;
    ack({ ops: game.drawing(pid(), d.chain, d.idx) });
  });

  // liar's dice
  socket.on('dc:act', d => run(g => (isDice(g) && d && typeof d === 'object' ? g.act(pid(), String(d.a), d) : null)));
  socket.on('dc:sit', on => run(g => (isDice(g) ? g.sit(pid(), !!on) : null)));
  socket.on('dc:settings', st => run(host(g => (isDice(g) ? g.setSettings(st || {}) : null))));
  socket.on('dc:bots', d => run(host(g => {
    if (!isDice(g) || !d || typeof d !== 'object') return null;
    if (typeof d.skill === 'string') g.setBotSkill(d.skill);
    if (d.clear) return g.removeBots();
    if (d.add) return g.addBots(d.add);
    return null;
  })));

  // bingo
  socket.on('bingo:claim', () => run(g => (isBingo(g) ? g.claim(pid()) : null)));
  socket.on('bingo:card', () => run(g => (isBingo(g) ? g.newCard(pid()) : null)));
  socket.on('bingo:settings', st => run(host(g => (isBingo(g) ? g.setSettings(st || {}) : null))));

  // sketch clash
  socket.on('sk:settings', st => run(host(g => (isSketch(g) ? g.setSettings(st || {}) : null))));
  socket.on('sk:choose', i => run(g => (isSketch(g) ? g.choose(pid(), i) : null)));
  let lastGuess = 0;
  socket.on('sk:guess', text => {
    if (!game || !isSketch(game) || Date.now() - lastGuess < 350) return;
    lastGuess = Date.now();
    run(g => { const r = g.guess(pid(), text); return r === 'ok' ? null : r; });
  });
  let drawBudget = 0, drawAt = Date.now();
  socket.on('sk:op', op => {
    if (!game || !isSketch(game)) return;
    // allow about 60 drawing messages a second
    drawBudget = Math.max(0, drawBudget - (Date.now() - drawAt) * 0.06); drawAt = Date.now();
    if (++drawBudget > 120) return;
    const out = game.draw(pid(), op);
    if (out) skSend(game, pid(), 'sk:op', { turn: game.turn, i: game.opsFor(pid()).length - 1, op: out }, socket.id);
  });
  socket.on('sk:undo', () => { if (game && isSketch(game) && game.undo(pid())) skSend(game, pid(), 'sk:ops', { turn: game.turn, ops: game.opsFor(pid()) }); });
  socket.on('sk:clear', () => { if (game && isSketch(game) && game.clear(pid())) skSend(game, pid(), 'sk:ops', { turn: game.turn, ops: [] }); });
  socket.on('sk:sync', () => { if (game && isSketch(game)) socket.emit('sk:ops', { turn: game.turn, ops: game.opsFor(pid()) }); });

  // quiz battle
  socket.on('quiz:answer', a => run(g => (isQuiz(g) ? g.answer(pid(), a) : null)));
  socket.on('quiz:save', data => run(host(g => (isQuiz(g) ? g.save(data) : null))));
  socket.on('quiz:next', () => run(host(g => { if (isQuiz(g)) g.next(); })));
  socket.on('quiz:end', () => run(host(g => { if (isQuiz(g)) g.end(); })));
  socket.on('quiz:lobby', () => run(host(g => { if (isQuiz(g)) g.backToLobby(); })));
  socket.on('quiz:img', (dataUrl, ack) => {
    if (typeof ack !== 'function') return;
    if (!game || !isQuiz(game) || game.hostId !== pid()) return ack({ error: 'Only the host can add pictures' });
    ack(game.addImage(dataUrl, crypto.randomBytes(12).toString('base64url')));
  });

  socket.on('chat', msg => {
    if (!game || isParty(game) || typeof msg !== 'string' || !msg.trim()) return;
    const p = game.players[pid()];
    game.addChat(p ? p.name : '?', msg.trim());
    io.to(game.id).emit('bubble', { playerId: pid(), msg: msg.trim().slice(0, 80) });
    broadcast(game);
  });

  const REACTIONS = ['😂', '😮', '🔥', '👏', '😭', '🤡', '💀', '🎉', '😤', '🙏'];
  let lastReact = 0;
  socket.on('react', emoji => {
    if (!game || !REACTIONS.includes(emoji) || Date.now() - lastReact < 600) return;
    lastReact = Date.now();
    io.to(game.id).emit('react', { playerId: game.pub ? game.pub(pid()) : pid(), emoji });
  });

  // ----- host controls -----
  // bots for the games without their own controls (host only)
  socket.on('bots', d => run(host(g => {
    if (!g.brain || !d || typeof d !== 'object') return null;
    if (typeof d.skill === 'string') g.setBotSkill(d.skill);
    if (d.clear) return g.removeBots();
    if (d.add) return g.addBots(d.add);
    return null;
  })));
  // team modes of existing games (duos, trios, squads)
  socket.on('tm:tset', st => run(host(g => (g.teams && g.setTeams && st && typeof st === 'object' ? g.setTeams(st) : null))));
  socket.on('tm:tpick', i => run(g => (g.teams && g.teamPick ? g.teamPick(pid(), i) : null)));
  socket.on('tm:tname', n => run(g => (g.teams && g.teamRename ? g.teamRename(pid(), n) : null)));
  socket.on('host:start', () => run(host(g => g.start())));
  socket.on('host:pause', () => run(host(g => { if (g.pause) g.pause(); })));
  socket.on('host:settings', (o = {}) => run(host(g => {
    if (isParty(g)) return null;
    if (o.dealer === 'raprap' || o.dealer === 'lyra') {
      if (g.settings.dealer !== o.dealer) { g.settings.dealer = o.dealer; g.say(o.dealer === 'raprap' ? 'Raprap here. Let’s play!' : 'Hi, I’m Lyra. Let’s play!'); }
    }
    const tt = toInt(o.turnTime);
    if (tt >= 5 && tt <= 300) g.settings.turnTime = tt;
    if (isBank(g)) {
      const mn = toInt(o.minBet), mx = toInt(o.maxBet);
      if (mn > 0 && mx >= mn && mx < 1e7) { g.settings.minBet = mn; g.settings.maxBet = mx; }
      g.addLog(`Host set bets to ${g.settings.minBet}–${g.settings.maxBet}`);
    } else {
      const sb = toInt(o.sb), bb = toInt(o.bb);
      if (sb > 0 && bb >= sb && bb < 1e7) { g.settings.sb = sb; g.settings.bb = bb; }
      g.addLog(`Host set blinds to ${g.settings.sb}/${g.settings.bb} (next hand)`);
    }
  })));
  socket.on('host:kick', seat => run(host(g => {
    if (isParty(g)) return g.kick(String(seat));
    const id = g.seats[toInt(seat)];
    return id ? g.stand(id) : null;
  })));
  socket.on('host:adjust', ({ seat, stack } = {}) => run(host(g => {
    if (isParty(g)) return null;
    const id = g.seats[toInt(seat)];
    const p = id && g.players[id];
    const n = toInt(stack);
    const busy = isBank(g) ? p && g.inRound(p) : g.hand && p && p.inHand;
    if (!p || !(n >= 0) || n > 1e9 || busy) return 'Can only adjust stacks between hands';
    g.addBuyIn(p, n - p.stack);
    g.addLog(`Host set ${p.name}'s stack to ${n}`);
    p.stack = n;
    if (!isBank(g)) g.maybeStart();
  })));

  socket.on('disconnect', () => {
    if (!game) return;
    const id = pid();
    const stillHere = [...(io.sockets.adapter.rooms.get(game.id) || [])]
      .some(sid => io.sockets.sockets.get(sid)?.data.playerId === id);
    const p = game.players[id];
    if (p && !stillHere) { p.connected = false; game.tick(); broadcast(game); }
  });
});

// Drop tables idle for 12 hours.
setInterval(() => {
  for (const [id, t] of lastActivity) if (Date.now() - t > 12 * 3600e3) { games.delete(id); lastActivity.delete(id); rankedRound.delete(id); rankings.lastChanges.delete(id); }
}, 600e3);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Haste Casino running on http://localhost:${PORT}`));
