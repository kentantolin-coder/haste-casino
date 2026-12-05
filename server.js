// Haste Casino server: one always-running Node process (e.g. a Render Web Service).
// Holds tables in memory and pushes each player their own view over Socket.IO.
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Game } = require('./game');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const games = new Map();
const lastActivity = new Map();

app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const toInt = v => Math.floor(Number(v));
function cleanName(n) {
  return (String(n || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16)) || 'Player';
}

app.post('/api/create', (req, res) => {
  const { hostId, sb, bb, startingStack } = req.body || {};
  if (typeof hostId !== 'string' || hostId.length < 8 || hostId.length > 64) return res.status(400).json({ error: 'bad host id' });
  const pos = (v, d) => { const n = toInt(v); return n > 0 && n < 1e7 ? n : d; };
  const s = pos(sb, 1), b = Math.max(pos(bb, 2), s);
  const id = crypto.randomBytes(8).toString('base64url');
  games.set(id, new Game(id, hostId, { sb: s, bb: b, startingStack: pos(startingStack, b * 100) }));
  lastActivity.set(id, Date.now());
  res.json({ id });
});

app.get('/game/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'table.html')));
app.get('/healthz', (req, res) => res.send('ok'));

function broadcast(g) {
  lastActivity.set(g.id, Date.now());
  const room = io.sockets.adapter.rooms.get(g.id);
  if (!room) return;
  for (const sid of room) {
    const sock = io.sockets.sockets.get(sid);
    if (sock) sock.emit('state', g.viewFor(sock.data.playerId));
  }
}

// Run due timers (turn clock, pause between streets/hands) for every table.
setInterval(() => { for (const g of games.values()) if (g.tick()) broadcast(g); }, 250);

io.on('connection', socket => {
  let game = null;
  const pid = () => socket.data.playerId;
  // Apply a change, run anything now due, and push the new state to the table.
  const run = fn => {
    if (!game) return;
    const err = fn(game);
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
    run(g => { g.join(playerId, cleanName(name)); });
  });

  socket.on('setName', name => run(g => {
    const p = g.players[pid()];
    if (p) { p.name = cleanName(name); if (g.ledger[p.id]) g.ledger[p.id].name = p.name; }
  }));
  socket.on('sit', ({ seat, buyIn } = {}) => run(g => g.sit(pid(), toInt(seat), buyIn)));
  socket.on('stand', () => run(g => g.stand(pid())));
  socket.on('rebuy', amt => run(g => g.rebuy(pid(), amt)));
  socket.on('sitOut', val => run(g => { g.setSittingOut(pid(), val); }));
  socket.on('show', () => run(g => { g.showCards(pid()); }));
  socket.on('action', ({ action, amount } = {}) => run(g => {
    const p = g.players[pid()];
    if (p) p.missedTurns = 0;
    return g.act(pid(), String(action), amount);
  }));

  socket.on('chat', msg => {
    if (!game || typeof msg !== 'string' || !msg.trim()) return;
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
    io.to(game.id).emit('react', { playerId: pid(), emoji });
  });

  // ----- host controls -----
  socket.on('host:start', () => run(host(g => { g.start(); })));
  socket.on('host:pause', () => run(host(g => { g.pause(); })));
  socket.on('host:settings', ({ sb, bb, turnTime } = {}) => run(host(g => {
    if (toInt(sb) > 0 && toInt(bb) >= toInt(sb) && toInt(bb) < 1e7) { g.settings.sb = toInt(sb); g.settings.bb = toInt(bb); }
    if (toInt(turnTime) >= 5 && toInt(turnTime) <= 300) g.settings.turnTime = toInt(turnTime);
    g.addLog(`Host set blinds to ${g.settings.sb}/${g.settings.bb} (next hand)`);
  })));
  socket.on('host:kick', seat => run(host(g => {
    const id = g.seats[toInt(seat)];
    return id ? g.stand(id) : null;
  })));
  socket.on('host:adjust', ({ seat, stack } = {}) => run(host(g => {
    const id = g.seats[toInt(seat)];
    const p = id && g.players[id];
    const n = toInt(stack);
    if (!p || !(n >= 0) || n > 1e9 || (g.hand && p.inHand)) return 'Can only adjust stacks between hands';
    g.addBuyIn(p, n - p.stack);
    g.addLog(`Host set ${p.name}'s stack to ${n}`);
    p.stack = n;
    g.maybeStart();
  })));

  socket.on('disconnect', () => {
    if (!game) return;
    const id = pid();
    const stillHere = [...(io.sockets.adapter.rooms.get(game.id) || [])]
      .some(sid => io.sockets.sockets.get(sid)?.data.playerId === id);
    const p = game.players[id];
    if (p && !stillHere) { p.connected = false; broadcast(game); }
  });
});

// Drop tables idle for 12 hours.
setInterval(() => {
  for (const [id, t] of lastActivity) if (Date.now() - t > 12 * 3600e3) { games.delete(id); lastActivity.delete(id); }
}, 600e3);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Haste Casino running on http://localhost:${PORT}`));
