// Hero Dash client: your runner's physics run here; everyone else is drawn from the server's position stream.
const $ = id => document.getElementById(id);
const gameId = decodeURIComponent(location.pathname.split('/').pop());
const pid = localStorage.feltId || (localStorage.feltId = crypto.randomUUID());
const joinedKey = 'raceJoined:' + gameId;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const secs = ms => (ms / 1000).toFixed(2) + 's';
const HI = h => S?.heroes?.[h]?.icon || '🧝';
const HN = h => S?.heroes?.[h]?.name || 'Hero';
const OB = { hurdle: { w: 20, h: 46 }, rock: { w: 34, h: 26 }, mud: { w: 84, h: 7 } };

let socket = null, S = null, offset = 0, stageKey = '';
const serverNow = () => Date.now() + offset;

// ---------- sound ----------
let muted = localStorage.hasteMuted === '1', actx = null;
function tone(freq, dur = 0.1, type = 'sine', vol = 0.1, delay = 0) {
  if (muted) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.05);
  } catch {}
}
const sfx = {
  step: () => tone(90 + Math.random() * 30, 0.05, 'triangle', 0.05),
  jump: () => { tone(300, 0.12, 'square', 0.04); tone(600, 0.1, 'square', 0.03, 0.05); },
  hit: () => tone(80, 0.25, 'sawtooth', 0.1),
  gem: () => [880, 1320, 1760].forEach((f, i) => tone(f, 0.1, 'triangle', 0.08, i * 0.05)),
  item: () => [400, 800, 1200, 1600].forEach((f, i) => tone(f, 0.08, 'square', 0.04, i * 0.04)),
  beep: hi => tone(hi ? 1046 : 523, hi ? 0.4 : 0.15, 'square', 0.06),
  finish: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.2, 'triangle', 0.1, i * 0.1)),
  storm: () => { tone(60, 0.6, 'sawtooth', 0.12); tone(1200, 0.08, 'square', 0.05, 0.05); },
};
$('soundBtn').onclick = () => { muted = !muted; localStorage.hasteMuted = muted ? '1' : '0'; $('soundBtn').textContent = muted ? '🔇' : '🔊'; };
$('soundBtn').textContent = muted ? '🔇' : '🔊';

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2600);
}
const inviteLink = () => `${location.origin}/game/${gameId}`;
async function copyInvite() { try { await navigator.clipboard.writeText(inviteLink()); toast('Invite link copied'); } catch { prompt('Copy this link', inviteLink()); } }
$('copyLink').onclick = copyInvite;

// ---------- joining ----------
async function boot() {
  let info;
  try { const r = await fetch(`/api/quiz/${encodeURIComponent(gameId)}/info?p=${encodeURIComponent(pid)}`); if (!r.ok) throw 0; info = await r.json(); }
  catch { $('panel').innerHTML = `<div class="qz-card qz-center"><h1>Race not found</h1><p class="muted">The link may be wrong, or the server restarted.</p><a class="btn primary" href="/">Back to the lobby</a></div>`; return; }
  if (info.isHost || info.joined || localStorage[joinedKey]) connect(localStorage.feltName || '');
  else showJoin(info);
}
function showJoin(info, err = '') {
  $('panel').innerHTML = `<form class="qz-card qz-join" id="joinForm">
    <div class="qz-emblem">⚔️</div><h1>Hero Dash</h1>
    <p class="muted">${info.count}/${info.max} heroes${info.phase === 'race' || info.phase === 'countdown' ? ' · a race is on, you can join the next one' : ''}</p>
    <label>Your nickname <input id="nick" maxlength="16" required autocomplete="off" placeholder="e.g. Sam" value="${esc(localStorage.feltName || '')}"></label>
    ${err ? `<p class="qz-err">${esc(err)}</p>` : ''}
    <button class="btn primary wide shine">⚔️ Join the race</button></form>`;
  $('nick').focus();
  $('joinForm').onsubmit = e => {
    e.preventDefault();
    const n = $('nick').value.trim(); if (!n) return;
    localStorage.feltName = n; localStorage[joinedKey] = '1'; connect(n);
  };
}
let joinError = '';
function connect(name) {
  if (socket) return;
  socket = io();
  socket.on('connect', () => socket.emit('join', { gameId, playerId: pid, name }));
  socket.on('notfound', () => { $('panel').innerHTML = '<div class="qz-card qz-center"><h1>Race not found</h1><a class="btn primary" href="/">Back to the lobby</a></div>'; });
  socket.on('toast', msg => { if (/full/i.test(msg)) { joinError = msg; delete localStorage[joinedKey]; } toast(msg); });
  socket.on('state', v => { offset = v.serverTime - Date.now(); onState(v); });
  socket.on('race:pos', m => onPositions(m));
}

// ---------- state ----------
function onState(v) {
  const prev = S; S = v;
  const se = v.series, pl = v.track && v.places[v.track.place];
  $('rcRace').textContent = se ? `Race ${se.race}/${se.rounds}${pl && v.phase !== 'lobby' ? ' · ' + pl.icon + ' ' + pl.name : ''}` : '';
  $('rcCount').textContent = `⚔️ ${v.players.length}/${v.settings.maxPlayers}`;
  if (!v.me) { showJoin({ count: v.players.length, max: v.settings.maxPlayers, phase: v.phase }, joinError); return; }
  const key = `${v.phase}|${v.round}`;
  if (key !== stageKey) { stageKey = key; enterPhase(v, prev); }
  else updatePanel(v);
  // Effects other people triggered (storms) get a flash and sound.
  for (const e of v.events || []) {
    if (seenEvents.has(e.at + e.by + e.kind)) continue;
    seenEvents.add(e.at + e.by + e.kind);
    if (e.kind === 'storm' && e.victims?.includes(v.me.id)) { sfx.storm(); flash('🌩️ Storm! Someone behind you zapped you'); shake = 0.5; }
    else if (e.kind === 'storm' && e.by === v.me.id) flash(`🌩️ You zapped ${e.victims.length} runner${e.victims.length === 1 ? '' : 's'} ahead!`);
  }
}
const seenEvents = new Set();

function enterPhase(v, prev) {
  const racing = (v.phase === 'race' || v.phase === 'countdown') && v.me.racing;
  $('hud').classList.toggle('hidden', !(v.phase === 'race' || v.phase === 'countdown'));
  $('controls').classList.toggle('hidden', !racing);
  $('keys').classList.toggle('hidden', !racing);
  document.body.classList.toggle('rc-racing', racing);
  $('banner').classList.add('hidden');
  if (v.phase === 'countdown') {
    resetMe(v); others.clear();
    const pl = v.places[v.track.place];
    setTimeout(() => flash(`${pl.icon} ${pl.name} · ${v.courses[v.series.course].name} · Race ${v.series.race}/${v.series.rounds}`), 50);
  }
  if (v.phase === 'race' && (!prev || prev.phase !== 'countdown') && !me.started) resetMe(v);
  if (v.phase === 'results' && prev && prev.phase === 'race') announce(v);
  renderPanel(v);
}

// ---------- my runner (local physics) ----------
const me = { x: 0, y: 0, vy: 0, speed: 0, air: 0, stumble: 0, mud: 0, hitSet: new Set(), got: new Set(), finished: false, step: 0, started: false, lastSend: 0, absorbed: 0 };
function resetMe(v) {
  Object.assign(me, { x: v.phase === 'race' ? v.me.x || 0 : 0, y: 0, vy: 0, speed: 0, air: 0, stumble: 0, mud: 0, finished: v.me.finish != null, step: 0, started: false, lastSend: 0, absorbed: 0 });
  me.hitSet = new Set(); me.got = new Set(v.me.got || []);
}
const fxOn = (who, k) => (who?.effects?.[k] || 0) > serverNow();
// Shared physics plus your hero's perk.
const phys = () => ({ mudFactor: 0.45, ...S.phys, ...(S.heroes[S.me.hero]?.mods || {}) });
function tapRun() {
  if (!canMove()) return;
  const P = phys();
  me.speed = Math.min(P.max, Math.max(me.speed, P.base) + P.tap);
  if (Math.random() < 0.5) sfx.step();
}
function jump() {
  if (!canMove()) return;
  const P = phys();
  if (me.y <= 0.5) { me.vy = P.jumpV; me.air = 0; sfx.jump(); }
  else if (fxOn(S.me, 'wings') && me.air < 1) { me.vy = P.jumpV * 0.9; me.air++; sfx.jump(); }
}
function useItem() { if (canMove() && S.me.item) { socket.emit('race:use'); sfx.item(); } }
const canMove = () => S && S.phase === 'race' && S.me.racing && !me.finished;

function physics(dt) {
  const P = phys(), now = serverNow(), t = performance.now();
  me.started = true;
  // Speed drifts back to the base pace; tapping pushes it up.
  if (me.speed > P.base) me.speed = Math.max(P.base, me.speed - P.decay * dt);
  else me.speed = Math.min(P.base, me.speed + P.base * 1.6 * dt);
  let v = me.speed;
  if (fxOn(S.me, 'boost')) v += P.boost;
  if (fxOn(S.me, 'slow')) v = Math.min(v, P.slowCap);
  if (t < me.mud) v *= P.mudFactor;
  if (t < me.stumble) v = 45;
  me.v = v;
  me.x += v * dt;
  const g = P.gravity * (fxOn(S.me, 'wings') ? P.wingsGravity : 1);
  me.vy -= g * dt;
  me.y = Math.max(0, me.y + me.vy * dt);
  if (me.y === 0) { me.vy = 0; me.air = 0; }
  me.step += v * dt * 0.055;
  // Obstacles
  for (let i = 0; i < S.track.obstacles.length; i++) {
    const o = S.track.obstacles[i], d = OB[o.type];
    if (me.hitSet.has(i) || Math.abs(o.x - me.x) > d.w / 2 + 16) continue;
    if (me.y < d.h) {
      me.hitSet.add(i);
      if (fxOn(S.me, 'shield') && me.absorbed < now - 300) { me.absorbed = now; socket.emit('race:hit'); burst(me.x, 30, '#7fd8ff', 14); sfx.gem(); continue; }
      socket.emit('race:hit');
      if (o.type === 'mud') { me.mud = t + P.mudMs; splash(me.x); }
      else { me.stumble = t + P.stumbleMs; me.speed = P.base * 0.6; shake = 0.35; sfx.hit(); burst(me.x, 40, '#ffe2a0', 10); }
    }
  }
  // Gems
  for (let i = 0; i < S.track.gems.length; i++) {
    const gm = S.track.gems[i];
    if (me.got.has(i) || Math.abs(gm.x - me.x) > 34 || Math.abs(me.y + 24 - gm.y) > 44) continue;
    me.got.add(i); socket.emit('race:pickup', i); sfx.gem(); burst(gm.x, gm.y, '#b57bff', 16);
  }
  if (me.x >= S.track.length && !me.finished) { me.finished = true; send(true); sfx.finish(); }
  if (t - me.lastSend > 80) send();
}
function send(force) {
  me.lastSend = performance.now();
  const t = performance.now();
  socket.emit('race:state', { x: Math.round(me.x), y: Math.round(me.y), f: (me.y > 0 ? 1 : 0) | (t < me.stumble ? 2 : 0) | (t < me.mud ? 4 : 0) });
}

// ---------- other runners (interpolated) ----------
const others = new Map(); // tag -> [{t,x,y,f,fin}]
function onPositions(m) {
  for (const [tag, x, y, f, fin] of m.p) {
    const buf = others.get(tag) || [];
    buf.push({ t: m.t, x, y, f, fin });
    while (buf.length > 12) buf.shift();
    others.set(tag, buf);
  }
}
function sample(tag) {
  const buf = others.get(tag);
  if (!buf || !buf.length) return null;
  const t = serverNow() - 180;
  for (let i = buf.length - 1; i > 0; i--) {
    const a = buf[i - 1], b = buf[i];
    if (a.t <= t && t <= b.t) { const k = (t - a.t) / Math.max(1, b.t - a.t); return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, f: b.f, fin: b.fin }; }
  }
  const l = buf[buf.length - 1];
  return { x: l.x, y: l.y, f: l.f, fin: l.fin };
}

// ---------- drawing ----------
const cv = $('cv'), ctx = cv.getContext('2d');
let W = 0, H = 0, K = 1, shake = 0;
function resize() {
  const r = $('arena').getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  W = r.width; H = r.height; K = Math.min(H / 300, W / 560); // keep ~560+ world units visible so you can see hurdles coming
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
new ResizeObserver(() => resize()).observe($('arena'));
const particles = [];
function burst(x, y, color, n) { for (let i = 0; i < n; i++) particles.push({ x, y, vx: (Math.random() - 0.5) * 300, vy: Math.random() * 300, life: 0.7, color }); }
function splash(x) { for (let i = 0; i < 12; i++) particles.push({ x, y: 4, vx: (Math.random() - 0.5) * 200, vy: 100 + Math.random() * 200, life: 0.6, color: '#6b4a2a' }); }
function flash(text) { const b = $('banner'); b.textContent = text; b.classList.remove('hidden'); b.style.animation = 'none'; void b.offsetWidth; b.style.animation = ''; clearTimeout(flash.t); flash.t = setTimeout(() => b.classList.add('hidden'), 2200); }

const hash = n => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
// Four places. Each one: sky, sun/moon, two hill layers, ground, roadside scenery and how obstacles look.
const THEMES = {
  sunfall: { sky: ['#1b1030', '#5a2a3a', '#e08a4a'], orb: ['#ffd59a', 0.78, 0.42, 34], hills: [['#3a1f35', 0.5, 'peak'], ['#2a1626', 0.32, 'peak']],
    ground: ['#8a5a32', '#4a2e18'], dash: '#ffffff12', side: 'crowd', crystal: '#e9b44c', marker: '#fff8' },
  jungle: { sky: ['#06201f', '#1d5a46', '#9ad48a'], orb: ['#fff6c8', 0.2, 0.3, 24], hills: [['#174a34', 0.6, 'canopy'], ['#0d3022', 0.42, 'canopy']],
    ground: ['#566f2c', '#2b3d18'], dash: '#ffffff10', side: 'jungle', crystal: '#5dff9a', marker: '#fffa' },
  ember: { sky: ['#070304', '#3a0d0a', '#b3381c'], orb: ['#ff7a3a', 0.7, 0.36, 40], hills: [['#2c0e0b', 0.58, 'jagged'], ['#160606', 0.38, 'jagged']],
    ground: ['#3e2a25', '#1a0f0d'], dash: '#ff6a2a22', side: 'ember', crystal: '#ff5a2a', marker: '#ffb08a' },
  frost: { sky: ['#071330', '#264a80', '#a6cbee'], orb: ['#f4f8ff', 0.82, 0.26, 22], hills: [['#5d7aa6', 0.58, 'snow'], ['#3d5a86', 0.38, 'snow']],
    ground: ['#eef4fa', '#a9bdd5'], dash: '#5a7aa026', side: 'frost', crystal: '#7fd8ff', marker: '#2a4a74' },
};
const theme = () => THEMES[S?.track?.place] || THEMES[lobbyPlace()] || THEMES.sunfall;
const lobbyPlace = () => { const p = S?.settings?.place; return p && p !== 'mix' ? p : ['sunfall', 'jungle', 'ember', 'frost'][Math.floor(performance.now() / 6000) % 4]; };

function drawHills(camX, gY, t, T) {
  for (const [col, hgt, shape] of T.hills) {
    const par = hgt > 0.45 ? 0.08 : 0.2;
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, gY);
    const step = (shape === 'canopy' ? 70 : 140) * K, off = (camX * par * K) % step, base = Math.floor(camX * par * K / step);
    const caps = [];
    for (let i = -1; i <= W / step + 2; i++) {
      const h = (0.4 + hash(base + i + par * 99) * 0.6) * gY * hgt, x0 = i * step - off;
      if (shape === 'canopy') { ctx.lineTo(x0, gY - h * 0.8); ctx.quadraticCurveTo(x0 + step / 2, gY - h * 1.15, x0 + step, gY - h * 0.8); }
      else if (shape === 'jagged') { ctx.lineTo(x0, gY - h); ctx.lineTo(x0 + step * 0.2, gY - h * 0.7); ctx.lineTo(x0 + step * 0.35, gY - h * 0.9); ctx.lineTo(x0 + step * 0.6, gY - h * 0.45); }
      else { ctx.lineTo(x0, gY - h); ctx.lineTo(x0 + step / 2, gY - h * 0.55); if (shape === 'snow') caps.push([x0, gY - h, step]); }
    }
    ctx.lineTo(W, gY); ctx.fill();
    // snow caps / lava glow on the peaks
    if (shape === 'snow') { ctx.fillStyle = '#f4f8ff'; for (const [x, y, st] of caps) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + st * 0.14, y + st * 0.12); ctx.lineTo(x - st * 0.14, y + st * 0.12); ctx.fill(); } }
  }
}

// Lane towers: a stone tower with a glowing crystal every 1500 units.
function drawTowers(camX, gY, t, T) {
  const sx = wx => (wx - camX) * K;
  for (let wx = Math.floor(camX / 1500) * 1500 + 750; sx(wx) < W + 80; wx += 1500) {
    const x = sx(wx); if (x < -80) continue;
    const top = gY - 120 * K;
    ctx.fillStyle = '#2a2430'; ctx.beginPath(); ctx.moveTo(x - 20 * K, gY - 14 * K); ctx.lineTo(x - 13 * K, top + 20 * K); ctx.lineTo(x + 13 * K, top + 20 * K); ctx.lineTo(x + 20 * K, gY - 14 * K); ctx.fill();
    ctx.fillStyle = '#3c3444'; for (let k = 0; k < 4; k++) ctx.fillRect(x - 16 * K + k * 2 * K, gY - 30 * K - k * 22 * K, 32 * K - k * 4 * K, 3 * K);
    ctx.fillStyle = '#4a4054'; ctx.fillRect(x - 18 * K, top + 14 * K, 36 * K, 8 * K);
    for (let k = -1; k <= 1; k++) ctx.fillRect(x + k * 12 * K - 4 * K, top + 6 * K, 8 * K, 8 * K);
    const pulse = 0.75 + Math.sin(t * 2.5 + wx) * 0.25, cy = top - 4 * K + Math.sin(t * 1.7 + wx) * 3 * K;
    const gl = ctx.createRadialGradient(x, cy, 1, x, cy, 30 * K); gl.addColorStop(0, T.crystal); gl.addColorStop(1, T.crystal + '00');
    ctx.globalAlpha = pulse; ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, cy, 30 * K, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    ctx.fillStyle = T.crystal; ctx.beginPath(); ctx.moveTo(x, cy - 12 * K); ctx.lineTo(x + 6 * K, cy); ctx.lineTo(x, cy + 10 * K); ctx.lineTo(x - 6 * K, cy); ctx.fill();
    ctx.fillStyle = '#fff8'; ctx.beginPath(); ctx.moveTo(x, cy - 10 * K); ctx.lineTo(x + 2 * K, cy - 2 * K); ctx.lineTo(x - 2 * K, cy); ctx.fill();
  }
}

// Scenery between the hills and the track.
function drawSide(camX, gY, t, T) {
  const sx = wx => (wx - camX) * K;
  if (T.side === 'crowd') {
    ctx.fillStyle = '#20121c'; ctx.fillRect(0, gY - 46 * K, W, 30 * K);
    for (let wx = Math.floor(camX / 14) * 14; sx(wx) < W; wx += 14) {
      ctx.fillStyle = `hsl(${hash(wx) * 360} 50% ${30 + hash(wx + 1) * 25}%)`;
      const bob = Math.sin(t * 6 + wx) * (S?.phase === 'race' ? 2 : 0.5);
      ctx.beginPath(); ctx.arc(sx(wx), gY - 34 * K + bob, 4 * K, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#e8dcc6'; ctx.fillRect(0, gY - 18 * K, W, 3 * K);
    for (let wx = Math.floor(camX / 60) * 60; sx(wx) < W; wx += 60) ctx.fillRect(sx(wx), gY - 18 * K, 3 * K, 18 * K);
  } else if (T.side === 'jungle') {
    for (let wx = Math.floor(camX / 26) * 26; sx(wx) < W + 30; wx += 26) {
      const r = (10 + hash(wx) * 10) * K;
      ctx.fillStyle = ['#1f6a3a', '#2a7d44', '#185a32'][Math.floor(hash(wx + 3) * 3)];
      ctx.beginPath(); ctx.arc(sx(wx), gY - r * 0.6, r, Math.PI, 0); ctx.fill();
    }
    for (let i = 0; i < 18; i++) { // fireflies
      const x = (hash(i) * W + t * 12 * (hash(i + 9) - 0.5) * K * 10) % W, y = gY * (0.45 + hash(i + 4) * 0.45) + Math.sin(t * 2 + i) * 8 * K;
      ctx.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(t * 1.5 + i * 2)); ctx.fillStyle = '#f6ff9a'; ctx.beginPath(); ctx.arc((x + W) % W, y, 2 * K, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#1c4a28'; ctx.lineWidth = 3 * K; // vines from the top
    for (let wx = Math.floor(camX * 0.6 / 90) * 90; (wx - camX * 0.6) * K < W; wx += 90) {
      const x = (wx - camX * 0.6) * K, len = (40 + hash(wx) * 70) * K;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.quadraticCurveTo(x + Math.sin(t + wx) * 8 * K, len / 2, x, len); ctx.stroke();
      ctx.fillStyle = '#2f8a46'; ctx.beginPath(); ctx.ellipse(x + 4 * K, len, 5 * K, 3 * K, 0.6, 0, 7); ctx.fill();
    }
  } else if (T.side === 'ember') {
    for (let wx = Math.floor(camX / 90) * 90; sx(wx) < W + 40; wx += 90) {
      const h = (14 + hash(wx) * 26) * K, w = (12 + hash(wx + 2) * 10) * K;
      ctx.fillStyle = '#1e0d0b'; ctx.fillRect(sx(wx) - w / 2, gY - h, w, h);
      ctx.fillStyle = '#ff5a1a66'; ctx.fillRect(sx(wx) - 1, gY - h * 0.8, 2, h * 0.5);
    }
    for (let i = 0; i < 40; i++) { // rising embers
      const x = (hash(i) * W + Math.sin(t + i) * 20) % W, y = H - ((t * (30 + hash(i + 1) * 50) * K + hash(i + 2) * H) % H);
      ctx.globalAlpha = 0.5 + hash(i + 3) * 0.5; ctx.fillStyle = i % 3 ? '#ff8a3a' : '#ffd25a'; ctx.fillRect(x, y, 2 * K, 2 * K);
    }
    ctx.globalAlpha = 1;
  } else if (T.side === 'frost') {
    for (let wx = Math.floor(camX / 48) * 48; sx(wx) < W + 40; wx += 48) {
      const h = (26 + hash(wx) * 26) * K, x = sx(wx + hash(wx + 1) * 20);
      ctx.fillStyle = '#1e3a4a'; for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(x, gY - h + k * h * 0.25); ctx.lineTo(x + (8 + k * 4) * K, gY - h * 0.45 + k * h * 0.22); ctx.lineTo(x - (8 + k * 4) * K, gY - h * 0.45 + k * h * 0.22); ctx.fill(); }
      ctx.fillStyle = '#f4f8ff'; ctx.beginPath(); ctx.moveTo(x, gY - h); ctx.lineTo(x + 4 * K, gY - h + 7 * K); ctx.lineTo(x - 4 * K, gY - h + 7 * K); ctx.fill();
    }
    // aurora
    ctx.globalAlpha = 0.18; ctx.strokeStyle = '#6dffc8'; ctx.lineWidth = 14 * K;
    ctx.beginPath(); for (let x = 0; x <= W; x += 20) ctx.lineTo(x, gY * 0.22 + Math.sin(x / 90 + t * 0.6) * 14 * K); ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
function drawWeather(t, T) {
  if (T.side !== 'frost') return;
  ctx.fillStyle = '#ffffffcc';
  for (let i = 0; i < 70; i++) {
    const x = (hash(i) * W + Math.sin(t + i) * 15 + t * 20 * K) % W, y = (hash(i + 5) * H + t * (25 + hash(i + 7) * 35) * K) % H;
    ctx.beginPath(); ctx.arc(x, y, (1 + hash(i + 2) * 1.6) * K, 0, 7); ctx.fill();
  }
}

function drawObstacle(o, x, rY, T) {
  const k = K, side = T.side;
  if (o.type === 'hurdle') { // 20 wide, 46 tall
    if (side === 'jungle') {
      ctx.fillStyle = '#5a3a1a'; ctx.fillRect(x - 11 * k, rY - 48 * k, 4 * k, 48 * k); ctx.fillRect(x + 7 * k, rY - 48 * k, 4 * k, 48 * k);
      for (let i = 0; i < 3; i++) { ctx.fillStyle = i % 2 ? '#7a5228' : '#8a5e2e'; ctx.beginPath(); ctx.roundRect(x - 14 * k, rY - (14 + i * 15) * k, 28 * k, 12 * k, 6 * k); ctx.fill();
        ctx.fillStyle = '#c89a5a'; ctx.beginPath(); ctx.ellipse(x + 12 * k, rY - (8 + i * 15) * k, 3 * k, 5 * k, 0, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#3f9a4a'; ctx.beginPath(); ctx.ellipse(x - 4 * k, rY - 46 * k, 9 * k, 3 * k, 0, 0, 7); ctx.fill();
    } else if (side === 'ember') {
      for (let i = -1; i <= 1; i++) {
        const h = (i === 0 ? 46 : 34) * k;
        ctx.fillStyle = '#1c1028'; ctx.beginPath(); ctx.moveTo(x + i * 9 * k - 7 * k, rY); ctx.lineTo(x + i * 9 * k, rY - h); ctx.lineTo(x + i * 9 * k + 7 * k, rY); ctx.fill();
        ctx.strokeStyle = '#ff6a2a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x + i * 9 * k, rY - h); ctx.lineTo(x + i * 9 * k + 7 * k, rY); ctx.stroke();
      }
    } else if (side === 'frost') {
      ctx.fillStyle = '#9fdcffaa'; ctx.strokeStyle = '#e8f8ff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x - 12 * k, rY - 46 * k, 24 * k, 46 * k, 3 * k); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffffaa'; ctx.fillRect(x - 8 * k, rY - 42 * k, 3 * k, 30 * k);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(x, rY - 46 * k, 14 * k, 4 * k, 0, 0, 7); ctx.fill();
    } else {
      ctx.fillStyle = '#fff'; ctx.fillRect(x - 10 * k, rY - 46 * k, 3 * k, 46 * k); ctx.fillRect(x + 7 * k, rY - 46 * k, 3 * k, 46 * k);
      for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#fff' : '#e0503d'; ctx.fillRect(x - 12 * k + i * 6 * k, rY - 46 * k, 6 * k, 7 * k); }
    }
  } else if (o.type === 'rock') { // 34 wide, 26 tall
    const [c1, c2] = { jungle: ['#5d6a5a', '#8a9a84'], ember: ['#2a1a18', '#4a2a22'], frost: ['#dfeaf6', '#ffffff'] }[side] || ['#6d6a72', '#9b97a0'];
    ctx.fillStyle = c1; ctx.beginPath(); ctx.ellipse(x, rY - 10 * k, 18 * k, 15 * k, 0, Math.PI, 0); ctx.lineTo(x + 18 * k, rY); ctx.lineTo(x - 18 * k, rY); ctx.fill();
    ctx.fillStyle = c2; ctx.beginPath(); ctx.ellipse(x - 5 * k, rY - 17 * k, 6 * k, 4 * k, -0.4, 0, 7); ctx.fill();
    if (side === 'jungle') { ctx.fillStyle = '#3f9a4a'; ctx.beginPath(); ctx.ellipse(x + 3 * k, rY - 23 * k, 12 * k, 4 * k, 0, 0, 7); ctx.fill(); }
    if (side === 'ember') { ctx.strokeStyle = '#ff6a2a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x - 8 * k, rY - 4 * k); ctx.lineTo(x - 2 * k, rY - 14 * k); ctx.lineTo(x + 6 * k, rY - 8 * k); ctx.lineTo(x + 10 * k, rY - 18 * k); ctx.stroke(); }
    if (side === 'frost') { ctx.strokeStyle = '#a9bdd5'; ctx.lineWidth = 1.5; ctx.stroke(); }
  } else { // mud: 84 wide, flat
    if (side === 'ember') {
      const gl = ctx.createRadialGradient(x, rY + 3 * k, 2, x, rY + 3 * k, 46 * k); gl.addColorStop(0, '#ffd25a'); gl.addColorStop(0.5, '#ff6a1a'); gl.addColorStop(1, '#a3201000');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.ellipse(x, rY + 3 * k, 46 * k, 9 * k, 0, 0, 7); ctx.fill();
    } else if (side === 'frost') {
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(x, rY + 2 * k, 44 * k, 9 * k, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#cfe0f0'; ctx.beginPath(); ctx.ellipse(x + 10 * k, rY + 2 * k, 20 * k, 4 * k, 0, Math.PI, 0); ctx.fill();
    } else {
      const [c1, c2] = side === 'jungle' ? ['#1e3a1a', '#3a5a22'] : ['#3b2412', '#5a3a1e'];
      ctx.fillStyle = c1; ctx.beginPath(); ctx.ellipse(x, rY + 3 * k, 44 * k, 8 * k, 0, 0, 7); ctx.fill();
      ctx.fillStyle = c2; ctx.beginPath(); ctx.ellipse(x - 8 * k, rY + 1 * k, 18 * k, 3 * k, 0, 0, 7); ctx.fill();
      if (side === 'jungle') { ctx.fillStyle = '#7aa04a'; const b = (performance.now() / 400) % 1; ctx.beginPath(); ctx.arc(x + 14 * k, rY + 2 * k - b * 4 * k, 2.5 * k * (1 - b), 0, 7); ctx.fill(); }
    }
  }
}

function drawWorld(camX, t) {
  const T = theme();
  const gY = H - 70 * K; // top of the ground
  const rY = gY + 44 * K; // where runners' feet touch
  const sx = wx => (wx - camX) * K;
  const sky = ctx.createLinearGradient(0, 0, 0, gY);
  sky.addColorStop(0, T.sky[0]); sky.addColorStop(0.55, T.sky[1]); sky.addColorStop(1, T.sky[2]);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, gY);
  const [oc, ox, oy, orad] = T.orb;
  ctx.fillStyle = oc; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(W * ox, gY * oy, orad * K, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  drawHills(camX, gY, t, T);
  drawSide(camX, gY, t, T);
  drawTowers(camX, gY, t, T);
  const gr = ctx.createLinearGradient(0, gY, 0, H);
  gr.addColorStop(0, T.ground[0]); gr.addColorStop(1, T.ground[1]);
  ctx.fillStyle = gr; ctx.fillRect(0, gY, W, H - gY);
  ctx.fillStyle = T.dash;
  for (let wx = Math.floor(camX / 40) * 40; sx(wx) < W; wx += 40) ctx.fillRect(sx(wx), gY + 10 * K, 18 * K, 2 * K);
  if (T.side === 'ember') { ctx.strokeStyle = '#ff5a1a44'; ctx.lineWidth = 1.5; for (let wx = Math.floor(camX / 110) * 110; sx(wx) < W; wx += 110) { const x = sx(wx); ctx.beginPath(); ctx.moveTo(x, gY + 20 * K); ctx.lineTo(x + 14 * K, gY + 30 * K); ctx.lineTo(x + 8 * K, gY + 46 * K); ctx.stroke(); } }
  if (!S?.track) return rY;
  const L = S.track.length;
  ctx.font = `700 ${11 * K}px Inter`; ctx.textAlign = 'center';
  for (let m = 500; m < L; m += 500) if (sx(m) > -40 && sx(m) < W + 40) { ctx.fillStyle = T.marker; ctx.fillText(`${Math.round(m / L * 100)}%`, sx(m), rY + 20 * K); ctx.fillRect(sx(m) - 1, rY, 2, 8 * K); }
  for (const [wx, label] of [[0, 'START'], [L, 'FINISH']]) {
    const x = sx(wx); if (x < -80 || x > W + 80) continue;
    for (let i = 0; i < 12; i++) for (let j = 0; j < 2; j++) { ctx.fillStyle = (i + j) % 2 ? '#111' : '#fff'; ctx.fillRect(x - 6 * K + j * 6 * K, rY - 120 * K + i * 10 * K, 6 * K, 10 * K); }
    ctx.fillStyle = '#e9b44c'; ctx.fillRect(x - 40 * K, rY - 140 * K, 80 * K, 20 * K);
    ctx.fillStyle = '#1d1206'; ctx.font = `900 ${12 * K}px Cinzel`; ctx.fillText(label, x, rY - 125 * K);
  }
  for (const o of S.track.obstacles) { const x = sx(o.x); if (x > -60 && x < W + 60) drawObstacle(o, x, rY, T); }
  // runes (power-up gems)
  for (let i = 0; i < S.track.gems.length; i++) {
    const gm = S.track.gems[i], x = sx(gm.x); if (x < -40 || x > W + 40 || me.got.has(i)) continue;
    const y = rY - gm.y * K - Math.sin(t * 3 + i) * 4 * K;
    const gl = ctx.createRadialGradient(x, y, 2, x, y, 22 * K); gl.addColorStop(0, '#d9b3ff'); gl.addColorStop(1, '#b57bff00');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y, 22 * K, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 1.5 + i);
    ctx.fillStyle = '#b57bff'; ctx.beginPath(); ctx.moveTo(0, -11 * K); ctx.lineTo(9 * K, 0); ctx.lineTo(0, 11 * K); ctx.lineTo(-9 * K, 0); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `900 ${10 * K}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('✦', 0, 1); ctx.restore();
    ctx.textBaseline = 'alphabetic';
  }
  return rY;
}

function drawRunner(x, y, gY, p, opts) {
  const { alpha = 1, scale = 1, step = 0, label = null, lane = 0, f = 0, fx = {}, isMe = false } = opts;
  const sz = 46 * K * scale;
  const bx = x, by = gY - lane * K - y * K;
  ctx.globalAlpha = alpha;
  // shadow
  ctx.fillStyle = '#0006'; ctx.beginPath(); ctx.ellipse(bx, gY - lane * K + 2, sz * 0.42 * Math.max(0.4, 1 - y / 200), 5 * K, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = p.color; ctx.lineWidth = 2.5 * K * scale; ctx.globalAlpha = alpha * 0.8;
  ctx.beginPath(); ctx.ellipse(bx, gY - lane * K + 2, sz * 0.36, 4.5 * K, 0, 0, 7); ctx.stroke(); ctx.globalAlpha = alpha;
  const bob = y > 0 ? 0 : -Math.abs(Math.sin(step)) * 6 * K * scale;
  const tilt = f & 2 ? Math.sin(performance.now() / 50) * 0.3 : y > 0 ? -0.15 : Math.sin(step * 2) * 0.05;
  ctx.save(); ctx.translate(bx, by + bob); ctx.rotate(tilt);
  // team colour: a glowing ring at the feet and a pennant on the back
  ctx.fillStyle = p.color; ctx.strokeStyle = '#000a'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(-sz * 0.28, -sz * 0.78); ctx.lineTo(-sz * 0.28, -sz * 0.35); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-sz * 0.28, -sz * 0.78); ctx.lineTo(-sz * 0.58, -sz * 0.7 + Math.sin(step * 2) * 3 * K); ctx.lineTo(-sz * 0.28, -sz * 0.6); ctx.fill(); ctx.stroke();
  ctx.font = `${sz}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",serif`; ctx.textAlign = 'center';
  ctx.fillText(HI(p.hero), 0, 0);
  ctx.restore();
  // effects
  const now = serverNow();
  if ((fx.shield || 0) > now) { ctx.strokeStyle = '#7fd8ffcc'; ctx.lineWidth = 3; ctx.fillStyle = '#7fd8ff22'; ctx.beginPath(); ctx.arc(bx, by - sz * 0.35, sz * 0.62, 0, 7); ctx.fill(); ctx.stroke(); }
  if ((fx.boost || 0) > now) { ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2; for (let i = 0; i < 5; i++) { const yy = by - sz * (0.15 + i * 0.12); const l = 30 + Math.random() * 40; ctx.beginPath(); ctx.moveTo(bx - sz * 0.5, yy); ctx.lineTo(bx - sz * 0.5 - l * K, yy); ctx.stroke(); } }
  if ((fx.wings || 0) > now) { ctx.font = `${sz * 0.5}px serif`; ctx.fillText('🪽', bx - sz * 0.05, by - sz * 0.65 + Math.sin(now / 80) * 3); }
  if ((fx.slow || 0) > now) { ctx.font = `${sz * 0.55}px serif`; ctx.fillText('🌩️', bx, by - sz * 1.05); }
  if (f & 2) { ctx.font = `${sz * 0.4}px serif`; ctx.fillText('💫', bx, by - sz * 0.95); }
  if (label) {
    ctx.font = `800 ${(isMe ? 13 : 11) * K}px Inter`; ctx.textAlign = 'center';
    const w = ctx.measureText(label).width + 10 * K;
    ctx.fillStyle = isMe ? '#e9b44c' : '#000a'; ctx.beginPath(); ctx.roundRect(bx - w / 2, by - sz * 1.32, w, 16 * K, 8 * K); ctx.fill();
    ctx.fillStyle = isMe ? '#1d1206' : '#fff'; ctx.fillText(label, bx, by - sz * 1.32 + 12 * K);
  }
  ctx.globalAlpha = 1;
}

let lastT = performance.now();
function frame(tms) {
  const dt = Math.min(0.05, (tms - lastT) / 1000); lastT = tms;
  if (!W) resize();
  const t = tms / 1000;
  ctx.save();
  if (shake > 0) { ctx.translate((Math.random() - 0.5) * 10 * shake, (Math.random() - 0.5) * 10 * shake); shake = Math.max(0, shake - dt); }
  const live = S && (S.phase === 'race' || S.phase === 'countdown') && S.track;
  if (live && S.phase === 'race' && S.me?.racing && !me.finished) physics(dt);
  // Keep telling the server we crossed the line until it has recorded it (a report can be dropped).
  if (live && S.phase === 'race' && S.me?.racing && me.finished && S.me.finish == null && performance.now() - me.lastSend > 150) send();
  // Camera follows you, or the leader if you're watching.
  let focusX = 0;
  const pos = new Map();
  if (live) for (const p of S.players) if (p.racing && p.id !== S.me?.id) { const s = sample(p.id); if (s) pos.set(p.id, s); }
  if (live) {
    if (S.me?.racing) focusX = me.x;
    else focusX = Math.max(0, ...[...pos.values()].map(s => s.x));
  } else focusX = (t * 60) % 4000;
  const camX = focusX - (W * 0.28) / K;
  const gY = drawWorld(camX, t);
  if (live) {
    const sx = wx => (wx - camX) * K;
    // others, back to front; a few depth lanes so a crowd of 30 stays readable
    let idx = 0;
    const list = S.players.filter(p => p.racing && p.id !== S.me?.id);
    const near = list.map(p => [p, pos.get(p.id)]).filter(([, s]) => s).sort((a, b) => Math.abs(a[1].x - focusX) - Math.abs(b[1].x - focusX));
    near.forEach(([p, s], i) => {
      const x = sx(s.x); if (x < -60 || x > W + 60) return;
      const lane = 10 + (hash(p.id.charCodeAt(0) + p.id.charCodeAt(1) * 7) * 26);
      drawRunner(x, s.y, gY, p, { alpha: 0.55, scale: 0.85, step: t * 9 + idx++, label: i < 8 ? p.name : null, lane, f: s.f, fx: p.effects });
    });
    if (S.me?.racing) drawRunner(sx(me.x), me.y, gY, S.me, { step: me.step, label: 'You', f: (performance.now() < me.stumble ? 2 : 0), fx: S.me.effects, isMe: true });
  } else if (S?.players) {
    // lobby: everyone trots in place
    S.players.slice(0, 12).forEach((p, i) => drawRunner(W * 0.08 + i * Math.min(70, W / 13), 0, gY, p, { step: t * 8 + i, label: p.name, isMe: p.id === S.me?.id, scale: 0.8 }));
  }
  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i]; q.life -= dt; if (q.life <= 0) { particles.splice(i, 1); continue; }
    q.x += q.vx * dt; q.y += q.vy * dt; q.vy -= 700 * dt;
    ctx.globalAlpha = Math.min(1, q.life * 2); ctx.fillStyle = q.color;
    ctx.beginPath(); ctx.arc((q.x - camX) * K, gY - q.y * K, 3 * K, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  }
  drawWeather(t, theme());
  // dust behind you when running
  if (live && S.phase === 'race' && S.me?.racing && me.y === 0 && !me.finished && Math.random() < 0.4) particles.push({ x: me.x - 20, y: 2, vx: -60 - Math.random() * 60, vy: 40 + Math.random() * 60, life: 0.4, color: '#c8a070' });
  ctx.restore();
  if (live) hud(pos);
  requestAnimationFrame(frame);
}

// ---------- HUD ----------
let lastCount = -1;
function hud(pos) {
  const L = S.track.length, now = serverNow();
  // countdown
  const cd = $('countdown');
  if (S.phase === 'countdown') {
    const n = Math.ceil((S.startAt - now) / 1000);
    cd.classList.remove('hidden');
    const txt = n > 3 ? 'Ready…' : n > 0 ? String(n) : 'GO!';
    if (cd.textContent !== txt) { cd.textContent = txt; cd.style.animation = 'none'; void cd.offsetWidth; cd.style.animation = ''; if (n <= 3) sfx.beep(n <= 0); }
  } else if (S.phase === 'race' && now - S.startAt < 900) { if (cd.textContent !== 'GO!') { cd.textContent = 'GO!'; sfx.beep(true); } cd.classList.remove('hidden'); }
  else cd.classList.add('hidden');
  // progress bar
  const prog = $('prog');
  const entries = S.players.filter(p => p.racing).map(p => {
    const x = p.id === S.me?.id && S.me.racing ? me.x : (pos.get(p.id)?.x || 0);
    return { p, x: Math.min(L, x) };
  });
  let html = '<div class="rc-flag">🏁</div>';
  for (const { p, x } of entries) html += `<i class="${p.id === S.me?.id ? 'me' : ''}" style="left:${(x / L) * 100}%;--c:${p.color}"></i>`;
  prog.innerHTML = html;
  // place
  if (S.me?.racing) {
    const fin = S.finished.indexOf(S.me.id);
    let place;
    if (fin >= 0) place = fin + 1;
    else place = S.finished.length + 1 + entries.filter(e => e.p.id !== S.me.id && !S.finished.includes(e.p.id) && e.x > me.x).length;
    $('place').innerHTML = `<b>${ord(place)}</b> / ${entries.length}`;
    if (me.finished && !$('banner').dataset.done) { $('banner').dataset.done = '1'; flash(`🏁 You finished ${ord(place)}!`); }
  } else $('place').innerHTML = '<b>Watching</b>';
  if (S.phase === 'race') {
    const el = now - S.startAt;
    $('timer').textContent = S.endsAt ? `⏱ ${Math.max(0, Math.ceil((S.endsAt - now) / 1000))}s left` : `⏱ ${secs(Math.max(0, el))}`;
  } else $('timer').textContent = '';
  // power-up + effects
  const it = S.me?.item;
  $('itemIcon').textContent = it ? S.items[it].icon : '·';
  $('itemBtn').classList.toggle('ready', !!it);
  $('itemBtn').title = it ? S.items[it].name : 'Grab a ✦ gem for a power-up';
  const fx = Object.entries(S.me?.effects || {}).filter(([, t]) => t > now);
  $('fxBadges').innerHTML = fx.map(([k, t]) => `<span>${k === 'slow' ? '🌩️ Slowed' : S.items[k].icon + ' ' + S.items[k].name} ${Math.ceil((t - now) / 1000)}s</span>`).join('');
}

// ---------- controls ----------
function press(el, fn) {
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.classList.add('down'); fn(); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(ev, () => el.classList.remove('down'));
}
press($('runBtn'), tapRun);
press($('jumpBtn'), jump);
press($('itemBtn'), useItem);
addEventListener('keydown', e => {
  if (e.target.closest('input,textarea')) return;
  if (['ArrowRight', 'd', 'D'].includes(e.key)) { if (!e.repeat) tapRun(); e.preventDefault(); }
  else if ([' ', 'ArrowUp', 'w', 'W'].includes(e.key)) { if (!e.repeat) jump(); e.preventDefault(); }
  else if (['e', 'E', 'Shift'].includes(e.key)) { useItem(); }
  else if (e.key === 'Enter' && S?.isHost && (S.phase === 'lobby' || S.phase === 'results')) socket.emit('host:start');
});
document.addEventListener('gesturestart', e => e.preventDefault());

// ---------- panel (lobby / results) ----------
function renderPanel(v) {
  const panel = $('panel');
  if (v.phase === 'countdown' || v.phase === 'race') {
    panel.innerHTML = v.me.racing ? '' : `<div class="qz-card qz-center rc-wait"><h2>Race in progress</h2><p class="muted">You'll be on the starting line for the next race. Enjoy the show!</p></div>`;
    delete $('banner').dataset.done;
    return;
  }
  if (v.phase === 'lobby') panel.innerHTML = lobbyHTML(v);
  else panel.innerHTML = resultsHTML(v);
  bindPanel();
}
function updatePanel(v) {
  if (v.phase !== 'lobby' && v.phase !== 'results') return;
  const el = $('rcPlayers'); if (el) el.innerHTML = playersHTML(v);
  const c = $('rcN'); if (c) c.textContent = v.players.length;
  for (const [id, fn] of [['rcHeroes', heroesHTML], ['rcSettings', settingsHTML]]) { const e = $(id); if (e) e.outerHTML = fn(v); }
  const sb = $('startBtn'); if (sb && v.phase === 'lobby') sb.textContent = `⚔️ Start ${v.settings.rounds > 1 ? `series (${v.settings.rounds} races)` : 'race'}`;
  bindPanel();
}
function playersHTML(v) {
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === v.me.id ? 'me' : ''}" style="--h:0" title="${esc(HN(p.hero))}">
    <i style="background:${p.color}">${HI(p.hero)}</i>${esc(p.name)}${v.isHost && p.id !== v.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function heroesHTML(v) {
  return `<div id="rcHeroes"><div class="rc-heroes">${Object.entries(v.heroes).map(([k, h]) => `<button class="rc-hero ${v.me.hero === k ? 'on' : ''}" data-hero="${k}" style="--c:${v.me.color}">
      <span class="ic">${h.icon}</span><b>${esc(h.name)}</b><small><em>${esc(h.perk)}:</em> ${esc(h.desc)}</small></button>`).join('')}</div>
    <div class="rc-swatches">${v.colors.map(c => `<button data-color="${c}" class="${v.me.color === c ? 'on' : ''}" style="background:${c}" title="Team colour"></button>`).join('')}</div></div>`;
}
const COURSE_HINT = { short: '~25s', medium: '~40s', long: '~65s' };
function settingsHTML(v) {
  const st = v.settings, locked = !v.isHost || (v.series && !v.series.done && v.phase !== 'lobby');
  const seg = (key, opts) => `<div class="seg rc-seg">${opts.map(([val, label]) => `<button data-set="${key}" data-val="${val}" class="${String(st[key]) === String(val) ? 'on' : ''}" ${locked ? 'disabled' : ''}>${label}</button>`).join('')}</div>`;
  return `<div id="rcSettings" class="rc-settings">
    <h3>Course</h3>${seg('course', Object.entries(v.courses).map(([k, c]) => [k, `${c.name}<small>${COURSE_HINT[k]}</small>`]))}
    <h3>Place</h3><div class="rc-places">${[...Object.entries(v.places), ['mix', { icon: '🎲', name: 'Mix', blurb: 'A different place every race' }]].map(([k, pl]) =>
      `<button data-set="place" data-val="${k}" class="rc-place-card pl-${k} ${st.place === k ? 'on' : ''}" ${locked ? 'disabled' : ''} title="${esc(pl.blurb)}"><span>${pl.icon}</span><b>${esc(pl.name)}</b></button>`).join('')}</div>
    <h3>Races in the series</h3>${seg('rounds', [1, 2, 3, 4, 5].map(n => [n, String(n)]))}
    <p class="muted small">${st.rounds === 1 ? 'One race, fastest wins.' : `Points every race (1st 12, 2nd 10, 3rd 8…). Most points after ${st.rounds} races is the champion.`}</p>
    ${locked && v.isHost ? '<p class="muted small">You can change these when the series ends.</p>' : ''}${!v.isHost ? '<p class="muted small">The host picks these.</p>' : ''}
  </div>`;
}
function lobbyHTML(v) {
  return `<div class="rc-lobby glass">
    <div class="rc-lobby-main">
      <h2>⚔️ Hero Dash</h2>
      <ul class="rc-how">
        <li><b>Tap RUN fast</b> (or <kbd>→</kbd>) to sprint. Stop tapping and you slow down.</li>
        <li><b>JUMP</b> (<kbd>Space</kbd>) over barricades and boulders. Hit one and you're stunned. Mud, swamp, lava and snow slow you.</li>
        <li>Grab <b>✦ runes</b> for power-ups, then press <b>item</b> (<kbd>E</kbd>):
          ⚡ Boost · 🛡️ Shield (blocks one hit or storm) · 🪽 Wings (float + double jump) · 🌩️ Storm (zaps everyone ahead of you)</li>
      </ul>
      <h3>Choose your hero</h3>
      ${heroesHTML(v)}
    </div>
    <div class="rc-lobby-side">
      <div class="qz-invite"><input readonly value="${esc(inviteLink())}" id="inviteIn"><button class="btn" id="inviteCopy">Copy</button></div>
      <div class="qz-pcount"><b id="rcN">${v.players.length}</b> / ${v.settings.maxPlayers} heroes</div>
      <div class="qz-chips" id="rcPlayers">${playersHTML(v)}</div>
      ${settingsHTML(v)}
      ${v.isHost ? `<button class="btn primary wide shine" id="startBtn">⚔️ Start ${v.settings.rounds > 1 ? `series (${v.settings.rounds} races)` : 'race'}</button>` : '<p class="muted">Waiting for the host to start…</p>'}
    </div></div>`;
}
const MEDAL = ['🥇', '🥈', '🥉'];
function titleChip(b) { return b ? `<span class="qz-title-chip" style="--tc:${b.color}">${esc(b.title)}</span>` : ''; }
const placeName = r => { const pl = S.places[r.place]; return pl ? `${pl.icon} ${pl.name}` : ''; };
function podiumHTML(top, sub) {
  return `<div class="qz-podium">${[top[1], top[0], top[2]].map((x, i) => !x ? '<div class="qz-pod empty"></div>' : `<div class="qz-pod p${x.place}" style="--d:${[0.6, 1.0, 0.3][i]}s">
      <div class="who"><i class="av" style="background:${x.color}">${HI(x.hero)}</i><b>${esc(x.name)}</b><span>${sub(x)}</span></div>
      <div class="col"><span class="qz-medal">${MEDAL[x.place - 1]}</span><span class="pl">${x.place}</span></div></div>`).join('')}</div>`;
}
function raceTable(v, rr, multi) {
  const rows = rr.standings.map(x => `<tr class="${x.id === v.me.id ? 'me' : ''} ${x.place === 1 && x.time != null ? 'win' : ''}">
      <td class="place">${x.place <= 3 && x.time != null ? MEDAL[x.place - 1] : x.place}</td>
      <td>${HI(x.hero)} <b>${esc(x.name)}</b></td>
      <td>${x.time != null ? secs(x.time) : `DNF · ${Math.round(x.x / rr.length * 100)}%`}</td><td>${x.hits}</td>${multi ? `<td>+${x.points}</td>` : ''}</tr>`).join('');
  return `<table class="qz-table"><thead><tr><th>#</th><th>Hero</th><th>Time</th><th>Crashes</th>${multi ? '<th>Pts</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>`;
}
function seriesTable(v, rows, badges = {}) {
  return `<table class="qz-table"><thead><tr><th>#</th><th>Hero</th><th>Points</th><th>Wins</th><th>Best</th></tr></thead><tbody>${rows.map(x => `<tr class="${x.id === v.me.id ? 'me' : ''} ${x.place === 1 && x.points > 0 ? 'win' : ''}">
      <td class="place">${x.place <= 3 && x.points > 0 ? MEDAL[x.place - 1] : x.place}</td><td>${HI(x.hero)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td>
      <td><b>${x.points}</b></td><td>${x.wins}</td><td>${x.time != null ? secs(x.time) : '–'}</td></tr>`).join('')}</tbody></table>`;
}
function resultsHTML(v) {
  const rr = v.raceResult, se = v.series; if (!rr || !se) return '';
  const multi = se.rounds > 1, look = `<div class="rc-look-wrap"><h3>Change your hero</h3>${heroesHTML(v)}</div>`;
  if (!se.done) { // between races
    const w = rr.standings[0], mine = rr.standings.find(s => s.id === v.me.id), myRow = se.table.find(s => s.id === v.me.id);
    return `<div class="qz-final rc-results">
      <div class="rc-inter glass">
        <small>Race ${rr.race} of ${rr.rounds} · ${placeName(rr)}</small>
        <h2>${w && w.time != null ? `🏁 ${HI(w.hero)} ${esc(w.name)} wins in ${secs(w.time)}` : 'Nobody finished'}</h2>
        ${mine ? `<p>You finished <b>${ord(mine.place)}</b> (+${mine.points} pts) · you're <b>${ord(myRow.place)}</b> overall with ${myRow.points} pts</p>` : ''}
        <div class="rc-next">Race ${rr.race + 1} starts in <b id="rcNext">…</b></div>
        ${v.isHost ? '<button class="btn primary shine" id="startBtn">⚔️ Start now</button>' : ''}
      </div>
      <div class="glass qz-results"><h3>Series standings after ${rr.race} of ${rr.rounds}</h3>${seriesTable(v, se.table)}</div>
      ${look}
      <div class="glass qz-results"><h3>Race ${rr.race} results</h3>${raceTable(v, rr, true)}</div>
    </div>`;
  }
  // series over
  const r = v.result, st = r.standings, badges = v.badges || {}, mine = st.find(s => s.id === v.me.id), b = mine && badges[mine.id];
  const w = st[0], won = mine && r.winners.includes(mine.id);
  const champ = !r.winners.length ? '<div class="qz-champ none"><h2>Nobody finished</h2></div>'
    : `<div class="qz-champ"><div class="crown">👑</div><small>${multi ? `Series champion · ${se.rounds} races` : `Race winner · ${placeName(rr)}`}</small><h2>${HI(w.hero)} ${esc(w.name)}</h2><span>${multi ? `${w.points} pts · ${w.wins} win${w.wins === 1 ? '' : 's'}` : secs(w.time)}</span></div>`;
  return `<div class="qz-final rc-results">
    ${champ}
    ${podiumHTML(st.slice(0, 3), x => multi ? `${x.points} pts` : x.time != null ? secs(x.time) : 'DNF')}
    ${mine ? `<div class="qz-mine big ${won ? 'won' : ''}">${won ? `<div class="qz-youwon">🏆 You won the ${multi ? 'series' : 'race'}!</div>` : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${multi ? `${mine.points} pts · ${mine.wins} race win${mine.wins === 1 ? '' : 's'}` : mine.time != null ? secs(mine.time) : 'Did not finish'}${b ? ' · ' + titleChip(b) : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${v.isHost ? `<button class="btn primary shine" id="startBtn">⚔️ ${multi ? 'New series' : 'Race again'}</button>` : '<p class="muted">Waiting for the host to start the next one…</p>'}</div>
    ${v.isHost ? `<div class="glass rc-host-set">${settingsHTML(v)}</div>` : ''}
    ${look}
    ${multi ? `<div class="glass qz-results"><h3>Final standings</h3>${seriesTable(v, st, badges)}</div>` : ''}
    <div class="glass qz-results"><h3>${multi ? `Race ${rr.race} results` : 'Results'}</h3>${multi ? raceTable(v, rr, true) : raceTable(v, rr, false)}
      <p class="muted small">${v.counted ? `${multi ? 'Series' : 'Race'} wins and podiums are saved to the Hero Dash Hall of Fame.` : 'Play with 2 or more heroes to count toward the Hall of Fame.'}
      <a href="/leaderboard#race" target="_blank">🏆 Hall of Fame</a></p></div>
  </div>`;
}
setInterval(() => { const e = $('rcNext'); if (e && S?.nextAt) e.textContent = Math.max(0, Math.ceil((S.nextAt - serverNow()) / 1000)) + 's'; }, 250);
function bindPanel() {
  const p = $('panel');
  p.querySelectorAll('[data-hero]').forEach(b => b.onclick = () => socket.emit('race:look', { hero: b.dataset.hero }));
  p.querySelectorAll('[data-color]').forEach(b => b.onclick = () => socket.emit('race:look', { color: b.dataset.color }));
  p.querySelectorAll('[data-set]').forEach(b => b.onclick = () => socket.emit('race:settings', { [b.dataset.set]: b.dataset.val }));
  if ($('startBtn')) $('startBtn').onclick = () => socket.emit('host:start');
  if ($('inviteCopy')) { $('inviteCopy').onclick = copyInvite; $('inviteIn').onclick = e => e.target.select(); }
}
document.addEventListener('click', e => {
  const k = e.target.closest('[data-kick]');
  if (k && S?.isHost) { const p = S.players.find(x => x.id === k.dataset.kick); if (p && confirm(`Remove ${p.name}?`)) socket.emit('host:kick', p.id); }
});

// ---------- winner announcement ----------
function announce(v) {
  const se = v.series, rr = v.raceResult; if (!se || !rr) return;
  const final = se.done, multi = se.rounds > 1;
  const w = final ? v.result.standings[0] : rr.standings[0];
  if (!w) return;
  const ok = final ? v.result.winners.length > 0 : w.time != null;
  const mine = w.id === v.me.id && ok;
  const label = final && multi ? `Series champion · ${se.rounds} races` : `Race ${rr.race}${multi ? ' of ' + se.rounds : ''} winner`;
  const sub = final && multi ? `${w.points} pts` : secs(w.time ?? 0);
  const ov = document.createElement('div');
  ov.className = 'qz-announce';
  ov.innerHTML = `<div class="stage1"><small>${final && multi ? 'After ' + se.rounds + ' races' : placeName(rr)}</small><h2>${final && multi ? 'And the champion is' : 'And the winner is'}<span class="dots"><i>.</i><i>.</i><i>.</i></span></h2></div>
    <div class="stage2">${ok ? `<div class="crown">👑</div><small>${label}</small><h1>${HI(w.hero)} ${esc(w.name)}</h1><span class="pts">${sub}</span>
      ${mine ? '<div class="qz-youwon">🏆 That\'s you! Congratulations!</div>' : ''}` : '<h1>Nobody finished</h1>'}
      <button class="btn primary shine">${final ? 'See results' : 'Standings'}</button></div>`;
  document.body.appendChild(ov);
  const lead = final ? 2100 : 1300;
  for (let i = 0; i < (final ? 18 : 10); i++) tone(140 + (i % 2) * 20, 0.05, 'triangle', 0.05 + i * 0.004, i * 0.11);
  setTimeout(() => { ov.classList.add('go'); sfx.finish(); }, lead);
  const close = () => { ov.classList.add('out'); setTimeout(() => ov.remove(), 500); };
  ov.querySelector('button').onclick = close;
  setTimeout(() => ov.isConnected && close(), final ? 7500 : 4800);
}

requestAnimationFrame(frame);
boot();
