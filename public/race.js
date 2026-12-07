// Derby Dash client: your runner's physics run here; everyone else is drawn from the server's position stream.
const $ = id => document.getElementById(id);
const gameId = decodeURIComponent(location.pathname.split('/').pop());
const pid = localStorage.feltId || (localStorage.feltId = crypto.randomUUID());
const joinedKey = 'raceJoined:' + gameId;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const secs = ms => (ms / 1000).toFixed(2) + 's';
const ANIMAL = { horse: '🐎', dog: '🐕' };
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
    <div class="qz-emblem">🏁</div><h1>Derby Dash</h1>
    <p class="muted">${info.count}/${info.max} racers${info.phase === 'race' || info.phase === 'countdown' ? ' · a race is on, you can join the next one' : ''}</p>
    <label>Your nickname <input id="nick" maxlength="16" required autocomplete="off" placeholder="e.g. Sam" value="${esc(localStorage.feltName || '')}"></label>
    ${err ? `<p class="qz-err">${esc(err)}</p>` : ''}
    <button class="btn primary wide shine">⚡ Join the race</button></form>`;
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
  $('rcRace').textContent = v.raceNo ? `Race ${v.raceNo}` : '';
  $('rcCount').textContent = `🏇 ${v.players.length}/${v.settings.maxPlayers}`;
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
  if (v.phase === 'countdown') { resetMe(v); others.clear(); }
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
function tapRun() {
  if (!canMove()) return;
  const P = S.phys;
  me.speed = Math.min(P.max, Math.max(me.speed, P.base) + P.tap);
  if (Math.random() < 0.5) sfx.step();
}
function jump() {
  if (!canMove()) return;
  const P = S.phys;
  if (me.y <= 0.5) { me.vy = P.jumpV; me.air = 0; sfx.jump(); }
  else if (fxOn(S.me, 'wings') && me.air < 1) { me.vy = P.jumpV * 0.9; me.air++; sfx.jump(); }
}
function useItem() { if (canMove() && S.me.item) { socket.emit('race:use'); sfx.item(); } }
const canMove = () => S && S.phase === 'race' && S.me.racing && !me.finished;

function physics(dt) {
  const P = S.phys, now = serverNow(), t = performance.now();
  me.started = true;
  // Speed drifts back to the base pace; tapping pushes it up.
  if (me.speed > P.base) me.speed = Math.max(P.base, me.speed - P.decay * dt);
  else me.speed = Math.min(P.base, me.speed + P.base * 1.6 * dt);
  let v = me.speed;
  if (fxOn(S.me, 'boost')) v += P.boost;
  if (fxOn(S.me, 'slow')) v = Math.min(v, P.slowCap);
  if (t < me.mud) v *= 0.45;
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
function drawWorld(camX, t) {
  const gY = H - 70 * K; // top of the dirt
  const rY = gY + 44 * K; // where runners' feet touch
  const sx = wx => (wx - camX) * K;
  // sky
  const sky = ctx.createLinearGradient(0, 0, 0, gY);
  sky.addColorStop(0, '#1b1030'); sky.addColorStop(0.55, '#5a2a3a'); sky.addColorStop(1, '#e08a4a');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, gY);
  ctx.fillStyle = '#ffd59a'; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(W * 0.78, gY * 0.42, 34 * K, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  // mountains (two parallax layers)
  for (const [par, col, hgt] of [[0.08, '#3a1f35', 0.5], [0.2, '#2a1626', 0.32]]) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, gY);
    const step = 140 * K, off = (camX * par * K) % step, base = Math.floor(camX * par * K / step);
    for (let i = -1; i <= W / step + 2; i++) {
      const h = (0.4 + hash(base + i + par * 99) * 0.6) * gY * hgt;
      ctx.lineTo(i * step - off, gY - h); ctx.lineTo(i * step - off + step / 2, gY - h * 0.55);
    }
    ctx.lineTo(W, gY); ctx.fill();
  }
  // crowd stands + fence
  ctx.fillStyle = '#20121c'; ctx.fillRect(0, gY - 46 * K, W, 30 * K);
  for (let wx = Math.floor(camX / 14) * 14; sx(wx) < W; wx += 14) {
    ctx.fillStyle = `hsl(${hash(wx) * 360} 50% ${30 + hash(wx + 1) * 25}%)`;
    const bob = Math.sin(t * 6 + wx) * (S?.phase === 'race' ? 2 : 0.5);
    ctx.beginPath(); ctx.arc(sx(wx), gY - 34 * K + bob, 4 * K, 0, 7); ctx.fill();
  }
  ctx.fillStyle = '#e8dcc6';
  ctx.fillRect(0, gY - 18 * K, W, 3 * K);
  for (let wx = Math.floor(camX / 60) * 60; sx(wx) < W; wx += 60) ctx.fillRect(sx(wx), gY - 18 * K, 3 * K, 18 * K);
  // ground
  const gr = ctx.createLinearGradient(0, gY, 0, H);
  gr.addColorStop(0, '#8a5a32'); gr.addColorStop(1, '#4a2e18');
  ctx.fillStyle = gr; ctx.fillRect(0, gY, W, H - gY);
  ctx.fillStyle = '#ffffff12';
  for (let wx = Math.floor(camX / 40) * 40; sx(wx) < W; wx += 40) ctx.fillRect(sx(wx), gY + 10 * K, 18 * K, 2 * K);
  if (!S?.track) return rY;
  const L = S.track.length;
  // distance markers
  ctx.font = `700 ${11 * K}px Inter`; ctx.textAlign = 'center';
  for (let m = 500; m < L; m += 500) if (sx(m) > -40 && sx(m) < W + 40) { ctx.fillStyle = '#fff8'; ctx.fillText(`${Math.round(m / L * 100)}%`, sx(m), rY + 20 * K); ctx.fillRect(sx(m) - 1, rY, 2, 8 * K); }
  // start & finish
  for (const [wx, label] of [[0, 'START'], [L, 'FINISH']]) {
    const x = sx(wx); if (x < -80 || x > W + 80) continue;
    for (let i = 0; i < 12; i++) for (let j = 0; j < 2; j++) { ctx.fillStyle = (i + j) % 2 ? '#111' : '#fff'; ctx.fillRect(x - 6 * K + j * 6 * K, rY - 120 * K + i * 10 * K, 6 * K, 10 * K); }
    ctx.fillStyle = '#e9b44c'; ctx.fillRect(x - 40 * K, rY - 140 * K, 80 * K, 20 * K);
    ctx.fillStyle = '#1d1206'; ctx.font = `900 ${12 * K}px Cinzel`; ctx.fillText(label, x, rY - 125 * K);
  }
  // obstacles
  for (let i = 0; i < S.track.obstacles.length; i++) {
    const o = S.track.obstacles[i], x = sx(o.x); if (x < -60 || x > W + 60) continue;
    if (o.type === 'hurdle') {
      ctx.fillStyle = '#fff'; ctx.fillRect(x - 10 * K, rY - 46 * K, 3 * K, 46 * K); ctx.fillRect(x + 7 * K, rY - 46 * K, 3 * K, 46 * K);
      for (let k = 0; k < 4; k++) { ctx.fillStyle = k % 2 ? '#fff' : '#e0503d'; ctx.fillRect(x - 12 * K + k * 6 * K, rY - 46 * K, 6 * K, 7 * K); }
    } else if (o.type === 'rock') {
      ctx.fillStyle = '#6d6a72'; ctx.beginPath(); ctx.ellipse(x, rY - 10 * K, 18 * K, 15 * K, 0, Math.PI, 0); ctx.lineTo(x + 18 * K, rY); ctx.lineTo(x - 18 * K, rY); ctx.fill();
      ctx.fillStyle = '#9b97a0'; ctx.beginPath(); ctx.ellipse(x - 5 * K, rY - 17 * K, 6 * K, 4 * K, -0.4, 0, 7); ctx.fill();
    } else {
      ctx.fillStyle = '#3b2412'; ctx.beginPath(); ctx.ellipse(x, rY + 3 * K, 44 * K, 8 * K, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#5a3a1e'; ctx.beginPath(); ctx.ellipse(x - 8 * K, rY + 1 * K, 18 * K, 3 * K, 0, 0, 7); ctx.fill();
    }
  }
  // gems
  for (let i = 0; i < S.track.gems.length; i++) {
    const gm = S.track.gems[i], x = sx(gm.x); if (x < -40 || x > W + 40 || me.got.has(i)) continue;
    const y = rY - gm.y * K - Math.sin(t * 3 + i) * 4 * K;
    const gl = ctx.createRadialGradient(x, y, 2, x, y, 22 * K); gl.addColorStop(0, '#d9b3ff'); gl.addColorStop(1, '#b57bff00');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y, 22 * K, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 1.5 + i);
    ctx.fillStyle = '#b57bff'; ctx.beginPath(); ctx.moveTo(0, -11 * K); ctx.lineTo(9 * K, 0); ctx.lineTo(0, 11 * K); ctx.lineTo(-9 * K, 0); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `900 ${10 * K}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', 0, 1); ctx.restore();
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
  const bob = y > 0 ? 0 : -Math.abs(Math.sin(step)) * 6 * K * scale;
  const tilt = f & 2 ? Math.sin(performance.now() / 50) * 0.3 : y > 0 ? -0.15 : Math.sin(step * 2) * 0.05;
  ctx.save(); ctx.translate(bx, by + bob); ctx.rotate(tilt);
  // colour saddle cloth
  ctx.fillStyle = p.color; ctx.strokeStyle = '#000a'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(-sz * 0.18, -sz * 0.62, sz * 0.34, sz * 0.24, 4 * K); ctx.fill(); ctx.stroke();
  ctx.scale(-1, 1);
  ctx.font = `${sz}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",serif`; ctx.textAlign = 'center';
  ctx.fillText(ANIMAL[p.animal] || '🐎', 0, 0);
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
  if (v.phase === 'lobby' || v.phase === 'results') {
    const el = $('rcPlayers'); if (el) el.innerHTML = playersHTML(v);
    const c = $('rcN'); if (c) c.textContent = v.players.length;
  }
}
function playersHTML(v) {
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === v.me.id ? 'me' : ''}" style="--h:0">
    <i style="background:${p.color}">${ANIMAL[p.animal]}</i>${esc(p.name)}${v.isHost && p.id !== v.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function lookHTML(v) {
  return `<div class="rc-look">
    <div class="seg">${['horse', 'dog'].map(a => `<button data-animal="${a}" class="${v.me.animal === a ? 'on' : ''}">${ANIMAL[a]} ${a === 'horse' ? 'Horse' : 'Dog'}</button>`).join('')}</div>
    <div class="rc-swatches">${v.colors.map(c => `<button data-color="${c}" class="${v.me.color === c ? 'on' : ''}" style="background:${c}" title="Colour"></button>`).join('')}</div></div>`;
}
function lobbyHTML(v) {
  return `<div class="rc-lobby glass">
    <div class="rc-lobby-main">
      <h2>🏁 Derby Dash</h2>
      <ul class="rc-how">
        <li><b>Tap RUN fast</b> (or <kbd>→</kbd>) to gallop faster. Stop tapping and you slow down.</li>
        <li><b>JUMP</b> (<kbd>Space</kbd>) over hurdles 🚧 and rocks 🪨. Hit one and you stumble. Mud slows you.</li>
        <li>Grab <b>✦ gems</b> for power-ups, then press <b>item</b> (<kbd>E</kbd>):<br>
          ⚡ Boost · 🛡️ Shield (blocks one hit or storm) · 🪽 Wings (float + double jump) · 🌩️ Storm (zaps everyone ahead of you)</li>
      </ul>
      <h3>Your racer</h3>
      ${lookHTML(v)}
    </div>
    <div class="rc-lobby-side">
      <div class="qz-invite"><input readonly value="${esc(inviteLink())}" id="inviteIn"><button class="btn" id="inviteCopy">Copy</button></div>
      <div class="qz-pcount"><b id="rcN">${v.players.length}</b> / ${v.settings.maxPlayers} racers</div>
      <div class="qz-chips" id="rcPlayers">${playersHTML(v)}</div>
      ${v.isHost ? '<button class="btn primary wide shine" id="startBtn">🏁 Start race</button>' : '<p class="muted">Waiting for the host to start the race…</p>'}
    </div></div>`;
}
const MEDAL = ['🥇', '🥈', '🥉'];
function titleChip(b) { return b ? `<span class="qz-title-chip" style="--tc:${b.color}">${esc(b.title)}</span>` : ''; }
function resultsHTML(v) {
  const r = v.result; if (!r) return '';
  const st = r.standings, badges = v.badges || {}, mine = st.find(s => s.id === v.me.id);
  const w = st[0];
  const top = st.slice(0, 3);
  const podium = [top[1], top[0], top[2]].map((x, i) => !x ? '<div class="qz-pod empty"></div>' : `<div class="qz-pod p${x.place}" style="--d:${[0.6, 1.0, 0.3][i]}s">
      <div class="who"><i class="av" style="background:${x.color}">${ANIMAL[x.animal]}</i><b>${esc(x.name)}</b><span>${x.time != null ? secs(x.time) : 'DNF'}</span></div>
      <div class="col"><span class="qz-medal">${MEDAL[x.place - 1]}</span><span class="pl">${x.place}</span></div></div>`).join('');
  const rows = st.map(x => `<tr class="${x.id === v.me.id ? 'me' : ''} ${x.place === 1 && x.time != null ? 'win' : ''}">
      <td class="place">${x.place <= 3 && x.time != null ? MEDAL[x.place - 1] : x.place}</td>
      <td>${ANIMAL[x.animal]} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td>
      <td>${x.time != null ? secs(x.time) : `DNF · ${Math.round(x.x / v.track.length * 100)}%`}</td><td>${x.hits}</td></tr>`).join('');
  const b = mine && badges[mine.id];
  return `<div class="qz-final rc-results">
    ${w && w.time != null ? `<div class="qz-champ"><div class="crown">👑</div><small>Race ${v.raceNo} winner</small><h2>${ANIMAL[w.animal]} ${esc(w.name)}</h2><span>${secs(w.time)}</span></div>`
      : '<div class="qz-champ none"><h2>Nobody finished</h2></div>'}
    <div class="qz-podium">${podium}</div>
    ${mine ? `<div class="qz-mine big ${r.winners.includes(mine.id) ? 'won' : ''}">${r.winners.includes(mine.id) ? '<div class="qz-youwon">🏆 You won the race!</div>' : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${mine.time != null ? secs(mine.time) : 'Did not finish'} · ${mine.hits} crash${mine.hits === 1 ? '' : 'es'}${b ? ' · ' + titleChip(b) : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${v.isHost ? '<button class="btn primary shine" id="startBtn">🏁 Race again</button>' : '<p class="muted">Waiting for the host to start the next race…</p>'}</div>
    <div class="rc-look-wrap"><h3>Change your racer</h3>${lookHTML(v)}</div>
    <div class="glass qz-results"><h3>Results</h3><table class="qz-table"><thead><tr><th>#</th><th>Racer</th><th>Time</th><th>Crashes</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="muted small">${v.counted ? 'Wins and podiums are saved to the Derby Hall of Fame.' : 'Race with 2 or more players to count toward the Derby Hall of Fame.'}
      <a href="/leaderboard#race" target="_blank">🏆 Derby Hall of Fame</a></p></div>
  </div>`;
}
function bindPanel() {
  const p = $('panel');
  p.querySelectorAll('[data-animal]').forEach(b => b.onclick = () => socket.emit('race:look', { animal: b.dataset.animal }));
  p.querySelectorAll('[data-color]').forEach(b => b.onclick = () => socket.emit('race:look', { color: b.dataset.color }));
  if ($('startBtn')) $('startBtn').onclick = () => socket.emit('host:start');
  if ($('inviteCopy')) { $('inviteCopy').onclick = copyInvite; $('inviteIn').onclick = e => e.target.select(); }
}
document.addEventListener('click', e => {
  const k = e.target.closest('[data-kick]');
  if (k && S?.isHost) { const p = S.players.find(x => x.id === k.dataset.kick); if (p && confirm(`Remove ${p.name}?`)) socket.emit('host:kick', p.id); }
});
// Looks change via state, so re-render the panel's look picker when it does.
const _update = updatePanel;
updatePanel = v => {
  _update(v);
  const look = document.querySelector('.rc-look');
  if (look) { look.outerHTML = lookHTML(v); bindPanel(); }
};

// ---------- winner announcement ----------
function announce(v) {
  const r = v.result, w = r?.standings[0];
  if (!w) return;
  const ov = document.createElement('div');
  ov.className = 'qz-announce';
  const mine = r.winners.includes(v.me.id);
  ov.innerHTML = `<div class="stage1"><small>Race ${v.raceNo}</small><h2>And the winner is<span class="dots"><i>.</i><i>.</i><i>.</i></span></h2></div>
    <div class="stage2">${w.time != null ? `<div class="crown">👑</div><small>Derby champion</small><h1>${ANIMAL[w.animal]} ${esc(w.name)}</h1><span class="pts">${secs(w.time)}</span>
      ${mine ? '<div class="qz-youwon">🏆 That\'s you! Congratulations!</div>' : ''}` : '<h1>Nobody finished</h1>'}
      <button class="btn primary shine">See results</button></div>`;
  document.body.appendChild(ov);
  for (let i = 0; i < 18; i++) tone(140 + (i % 2) * 20, 0.05, 'triangle', 0.05 + i * 0.004, i * 0.11);
  setTimeout(() => { ov.classList.add('go'); sfx.finish(); }, 2100);
  const close = () => { ov.classList.add('out'); setTimeout(() => ov.remove(), 500); };
  ov.querySelector('button').onclick = close;
  setTimeout(() => ov.isConnected && close(), 7500);
}

requestAnimationFrame(frame);
boot();
