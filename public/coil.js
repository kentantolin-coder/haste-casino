// Coil Clash: the browser side. The server runs the arena; this page draws it, smooths the 10-a-second
// snapshots into 60 frames a second, and sends where you're steering and whether you're boosting.
const COLORS = ['#ff5a5f', '#ffd23f', '#3ec1d3', '#7bd35a', '#b06cff', '#ff8a3c', '#ff7ab6', '#4c8dff', '#2ee6a6', '#f2f2f2', '#e9b44c', '#ff4fa3', '#9be15d', '#00c2ff', '#c58bff'];
const width = len => (16 + Math.sqrt(len) * 1.6) / 2; // the radius the server collides with
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
let S = null, view = null;
let prev = null, cur = null, curAt = 0;      // the last two snapshots
let canvas = null, ctx = null, raf = 0, feed = [];
const input = { a: 0, b: false, keys: 0, sentA: null, sentB: null, sentAt: 0 };
const tone = (...a) => Party.tone(...a);

// ---------------------------------------------------------------- state
function onState(v, p) {
  S = v;
  BotsUI.mount($('botsBox'), v.botInfo, v.isHost, Party.socket);
  $('clInfo').textContent = v.phase === 'play' ? `Match ${v.matchNo}` : v.phase === 'final' ? 'Results' : 'Lobby';
  const key = v.phase + ':' + v.matchNo;
  if (view !== key) {
    view = key;
    if (v.phase === 'play') { prev = cur = null; feed = []; renderGame(); }
    else stopGame();
    if (v.phase === 'final' && v.result) {
      const top = v.result.standings[0];
      if (top) Party.announce({ small: 'Coil Clash', title: 'The longest coil', name: top.name, sub: `${top.score} long · ${top.kills} take-down${top.kills === 1 ? '' : 's'}`, mine: top.id === v.me.id });
    }
  }
  if (v.phase === 'lobby') renderLobby();
  else if (v.phase === 'final') renderFinal();
  else updateBoard();
}

// ---------------------------------------------------------------- lobby
function chipsHTML(v) {
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === v.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${v.isHost && p.id !== v.me.id && !p.bot ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function lengthsHTML(v) {
  return `<h3>Match length</h3><div class="cl-opts">${v.lengths.map(m => `<button class="btn ${v.settings.minutes === m ? 'on' : ''}" data-min="${m}" ${v.isHost ? '' : 'disabled'}>${m} min</button>`).join('')}</div>`;
}
function renderLobby() {
  const v = S, st = $('stage');
  const live = v.players.filter(p => p.connected || p.bot).length;
  if (!st.querySelector('.cl-lobby')) {
    st.innerHTML = `<div class="cl-lobby">
      <div class="glass cl-lobby-main">
        <h2>🪙 Coil Clash</h2>
        <p class="muted">Steer a coil of casino chips around the arena. Eat the glowing pellets to grow longer, and make the others crash into you. Up to 30 players and bots at once.</p>
        <h3>How to play</h3>
        <ul class="rc-how">
          <li><b>Steer:</b> move the mouse (or drag a finger) where you want to go. Arrow keys or A / D work too.</li>
          <li><b>Boost:</b> hold the mouse button, Space or W, or the ⚡ button on a phone. Boosting burns some of your length.</li>
          <li><b>Crash:</b> if your head touches another coil or the arena wall, you burst into pellets. You're back in 3 seconds.</li>
          <li><b>Win:</b> the longest length you reach during the match counts. Take-downs break ties.</li>
        </ul>
      </div>
      <div class="glass cl-lobby-side">
        ${Party.inviteHTML()}
        <div class="qz-pcount"><b id="clN"></b> / ${v.settings.maxPlayers} players</div>
        <div class="qz-chips" id="clPlayers"></div>
        <div id="botsBox"></div>
        <div id="clLen"></div>
        <div id="clStart"></div>
      </div>
    </div>`;
    BotsUI.mount($('botsBox'), v.botInfo, v.isHost, Party.socket);
  }
  $('clN').textContent = v.players.length;
  $('clPlayers').innerHTML = chipsHTML(v);
  $('clLen').innerHTML = lengthsHTML(v);
  $('clStart').innerHTML = v.isHost
    ? `<button class="btn primary wide shine" id="startBtn" ${live < 1 ? 'disabled' : ''}>🪙 Start the match</button>
       <p class="muted small">${live < 2 ? 'You can play alone, but it\'s better with friends or bots. Send the invite link or add bots above.' : ''}</p>`
    : '<p class="muted">Waiting for the host to start…</p>';
  bindCommon();
}
function bindCommon() {
  const st = $('stage');
  st.querySelectorAll('[data-min]').forEach(b => b.onclick = () => Party.emit('cl:settings', { minutes: +b.dataset.min }));
  const sb = $('startBtn'); if (sb) sb.onclick = () => Party.emit('host:start');
  const lb = $('clLobbyBtn'); if (lb) lb.onclick = () => Party.emit('cl:lobby');
}

// ---------------------------------------------------------------- results
function renderFinal() {
  const v = S, r = v.result, st = $('stage');
  if (!r) return;
  const badges = v.badges || {}, mine = r.standings.find(s => s.id === v.me.id), b = mine && badges[mine.id];
  st.innerHTML = `<div class="cl-final">
    <div class="glass">
      <h2>🪙 Match ${v.matchNo} results</h2>
      ${Party.podiumHTML(r.standings.slice(0, 3), x => `${x.score} long`)}
      ${mine ? `<p class="cl-you">You finished <b>${ord(mine.place)}</b>, with a best length of <b>${mine.score}</b> and ${mine.kills} take-down${mine.kills === 1 ? '' : 's'}. ${b ? `Your title: ${titleChip(b)}` : ''}</p>` : ''}
      <table class="lb-table"><thead><tr><th>#</th><th>Player</th><th>Best length</th><th>Take-downs</th><th>Crashes</th></tr></thead><tbody>
      ${r.standings.map(x => `<tr class="${x.id === v.me.id ? 'me' : ''}"><td>${x.place <= 3 ? MEDAL[x.place - 1] : x.place}</td><td>${avatar(x)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td><td>${x.score}</td><td>${x.kills}</td><td>${x.deaths}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div class="glass cl-lobby-side">
      <div id="botsBox"></div>
      <div id="clLen">${lengthsHTML(v)}</div>
      ${v.isHost ? `<button class="btn primary wide shine" id="startBtn">🔁 Play again</button><button class="btn wide" id="clLobbyBtn">Back to the lobby</button>` : '<p class="muted">Waiting for the host…</p>'}
    </div>
  </div>`;
  BotsUI.mount($('botsBox'), v.botInfo, v.isHost, Party.socket);
  bindCommon();
}

// ---------------------------------------------------------------- the match
function renderGame() {
  const st = $('stage');
  st.innerHTML = `<div class="cl-game">
    <canvas id="clCanvas"></canvas>
    <div class="cl-hud"><div class="cl-stat"><b id="clLenNow">0</b><small>length</small></div><div class="cl-stat"><b id="clRank">–</b><small>rank</small></div><div class="cl-stat"><b id="clTime">–</b><small>left</small></div></div>
    <div class="cl-board" id="clBoard"></div>
    <div class="cl-feed" id="clFeed"></div>
    <div class="cl-dead hidden" id="clDead"></div>
    <button class="cl-boost" id="clBoost">⚡</button>
    ${S.isHost ? '<button class="btn ghost cl-end" id="clLobbyBtn">End match</button>' : ''}
  </div>`;
  canvas = $('clCanvas'); ctx = canvas.getContext('2d');
  resize();
  bindInput();
  const lb = $('clLobbyBtn'); if (lb) lb.onclick = () => { if (confirm('End the match now and show the results?')) Party.emit('cl:lobby'); };
  updateBoard();
  cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
}
function stopGame() { cancelAnimationFrame(raf); raf = 0; canvas = null; input.b = false; }
function resize() {
  if (!canvas) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = canvas.clientWidth * dpr; canvas.height = canvas.clientHeight * dpr;
  Party.emit('cl:view', { w: canvas.clientWidth, h: canvas.clientHeight });
}
window.addEventListener('resize', resize);

function updateBoard() {
  const v = S, el = $('clBoard');
  if (!el || !v.board) return;
  el.innerHTML = `<h4>🏆 Longest</h4>${v.board.map((r, i) => `<div class="${r.id === v.me.id ? 'me' : ''}"><span>${i + 1}. ${esc(r.name)}</span><b>${r.len}</b></div>`).join('')}
    ${v.myRank > 10 ? `<div class="me"><span>${v.myRank}. ${esc(v.me.name)}</span><b></b></div>` : ''}`;
  $('clRank').textContent = v.myRank ? '#' + v.myRank : '–';
}

function onSnap(s) {
  prev = cur; cur = s; curAt = performance.now();
  if (s.me && !s.me.alive && !onSnap.dead) { onSnap.dead = true; tone(180, 0.25, 'sawtooth', 0.08); tone(110, 0.35, 'sawtooth', 0.08, 0.12); }
  if (s.me && s.me.alive) onSnap.dead = false;
  if (s.me && s.me.l > (onSnap.lastLen || 0) + 3 && s.me.alive) { tone(660 + Math.min(600, s.me.l), 0.04, 'sine', 0.025); }
  if (s.me) onSnap.lastLen = s.me.l;
}
function onEvents(list) {
  const me = S && S.me && S.me.id;
  for (const e of list) {
    if (e.k !== 'crash') continue;
    const txt = e.byName ? `<b>${esc(e.byName)}</b> took down <b>${esc(e.name)}</b> <small>(${e.len})</small>` : `<b>${esc(e.name)}</b> hit the wall <small>(${e.len})</small>`;
    feed.unshift({ html: txt, mine: e.by === me || e.who === me, at: performance.now() });
    if (e.by === me) { tone(523, 0.1, 'triangle', 0.08); tone(784, 0.15, 'triangle', 0.08, 0.08); }
  }
  feed = feed.slice(0, 5);
  const el = $('clFeed');
  if (el) el.innerHTML = feed.map(f => `<div class="${f.mine ? 'me' : ''}">${f.html}</div>`).join('');
}

// ---------------------------------------------------------------- input
function bindInput() {
  const c = canvas;
  const aim = (x, y) => { const r = c.getBoundingClientRect(); input.a = Math.atan2(y - r.top - r.height / 2, x - r.left - r.width / 2); input.keys = 0; };
  c.onmousemove = e => aim(e.clientX, e.clientY);
  c.onmousedown = e => { aim(e.clientX, e.clientY); input.b = true; };
  window.onmouseup = () => { input.b = false; };
  c.addEventListener('touchstart', e => { e.preventDefault(); const t = e.touches[0]; aim(t.clientX, t.clientY); }, { passive: false });
  c.addEventListener('touchmove', e => { e.preventDefault(); const t = e.touches[0]; aim(t.clientX, t.clientY); }, { passive: false });
  const bb = $('clBoost');
  const on = e => { e.preventDefault(); input.b = true; bb.classList.add('on'); }, off = e => { e.preventDefault(); input.b = false; bb.classList.remove('on'); };
  bb.addEventListener('touchstart', on, { passive: false }); bb.addEventListener('touchend', off, { passive: false });
  bb.onmousedown = on; bb.onmouseup = off;
}
const held = new Set();
document.addEventListener('keydown', e => {
  if (!canvas || e.target.closest('input,textarea')) return;
  const k = e.key.toLowerCase();
  if ([' ', 'w', 'arrowup'].includes(k)) { input.b = true; e.preventDefault(); }
  if (['arrowleft', 'a', 'arrowright', 'd'].includes(k)) { held.add(k); e.preventDefault(); }
});
document.addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  if ([' ', 'w', 'arrowup'].includes(k)) input.b = false;
  held.delete(k);
});
function sendInput(dt, headA) {
  const turn = (held.has('arrowleft') || held.has('a') ? -1 : 0) + (held.has('arrowright') || held.has('d') ? 1 : 0);
  if (turn) { if (!input.keys) input.a = headA; input.keys = 1; input.a += turn * 3.6 * dt; }
  const now = performance.now();
  const changed = input.sentA === null || Math.abs(input.a - input.sentA) > 0.03 || input.b !== input.sentB;
  if (changed && now - input.sentAt > 60) {
    input.sentA = input.a; input.sentB = input.b; input.sentAt = now;
    Party.emit('cl:steer', { a: Math.round(input.a * 1000) / 1000, b: input.b ? 1 : 0 });
  }
}

// ---------------------------------------------------------------- drawing
let lastFrame = 0, camX = 0, camY = 0, zoom = 0.9;
function lerpCoil(c) {
  // smooth between the last two snapshots
  const p = prev && prev.coils.find(o => o.id === c.id);
  const k = Math.min(1.2, (performance.now() - curAt) / 100);
  if (!p) return c.p;
  const out = new Array(c.p.length);
  for (let i = 0; i < c.p.length; i++) {
    const a = p.p[i] != null ? p.p[i] : c.p[i];
    out[i] = a + (c.p[i] - a) * k;
  }
  return out;
}
function frame(t) {
  if (!canvas) return;
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.05, (t - (lastFrame || t)) / 1000); lastFrame = t;
  const W = canvas.width, H = canvas.height, dpr = W / canvas.clientWidth;
  const v = S, s = cur;
  if (S.endsAt) $('clTime').textContent = fmt(S.endsAt - Party.now());
  ctx.fillStyle = '#081a12'; ctx.fillRect(0, 0, W, H);
  if (!s) return;
  const coils = s.coils.map(c => ({ ...c, pts: lerpCoil(c) }));
  const mine = coils.find(c => c.id === v.me.id);
  if (mine) { camX = mine.pts[0]; camY = mine.pts[1]; } else if (s.me) { camX += (s.me.x - camX) * 0.1; camY += (s.me.y - camY) * 0.1; }
  const zWant = (s.me && s.me.alive ? Math.max(0.55, 1.15 - s.me.l / 900) : 0.7) * Math.min(1, Math.max(0.7, canvas.clientWidth / 900));
  zoom += (zWant - zoom) * Math.min(1, dt * 3);
  sendInput(dt, mine ? mine.a : 0);
  $('clLenNow').textContent = s.me ? (s.me.alive ? s.me.l : 0) : 0;

  ctx.save();
  ctx.translate(W / 2, H / 2); ctx.scale(zoom * dpr, zoom * dpr); ctx.translate(-camX, -camY);
  const R = v.R;
  // outside the arena
  ctx.fillStyle = '#2a0b0b'; ctx.fillRect(camX - W / zoom, camY - H / zoom, 2 * W / zoom, 2 * H / zoom);
  // the felt
  ctx.fillStyle = '#0d5c3a'; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
  ctx.save(); ctx.clip();
  const g = 120, x0 = Math.floor((camX - W / zoom) / g) * g, y0 = Math.floor((camY - H / zoom) / g) * g;
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 2;
  for (let x = x0; x < camX + W / zoom; x += g) for (let y = y0; y < camY + H / zoom; y += g) { ctx.beginPath(); ctx.arc(x + ((y / g) % 2 ? g / 2 : 0), y, 10, 0, 7); ctx.stroke(); }
  ctx.restore();
  ctx.strokeStyle = '#e9b44c'; ctx.lineWidth = 14; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,60,60,0.6)'; ctx.lineWidth = 4; ctx.setLineDash([30, 20]); ctx.beginPath(); ctx.arc(0, 0, R + 14, 0, 7); ctx.stroke(); ctx.setLineDash([]);

  // pellets
  const f = s.food;
  for (let i = 0; i < f.length; i += 5) {
    const x = f[i + 1], y = f[i + 2], val = f[i + 3], col = COLORS[(f[i + 4] || 0) % COLORS.length];
    const r = 3 + Math.min(9, val * 1.5) + Math.sin(t / 300 + f[i]) * 0.8;
    ctx.globalAlpha = 0.25; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, 7); ctx.fill();
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  }
  // coils: yours on top
  coils.sort((a, b) => (a.id === v.me.id) - (b.id === v.me.id));
  for (const c of coils) drawCoil(c, t, c.id === v.me.id);
  ctx.restore();
  drawMinimap(s, R, W, H, dpr);
  // death screen
  const d = $('clDead');
  if (s.me && !s.me.alive) {
    d.classList.remove('hidden');
    d.innerHTML = `<h2>💥 ${s.me.by ? `${esc(s.me.by)} took you down` : 'You crashed'}</h2><p>You were ${s.me.dl} long. Back in ${Math.max(0, Math.ceil(((s.me.at || 0) - Party.now()) / 1000))}…</p>`;
  } else d.classList.add('hidden');
}
function drawCoil(c, t, mine) {
  const p = c.pts, w = width(c.l), col = COLORS[c.c % COLORS.length];
  const n = p.length / 2;
  if (n < 1) return;
  if (c.b) { ctx.shadowColor = col; ctx.shadowBlur = 25; }
  // body, tail first: chips every half step
  for (let i = n - 1; i >= 0; i--) {
    const x = p[i * 2], y = p[i * 2 + 1];
    for (const half of i < n - 1 ? [1, 0] : [0]) {
      const hx = half ? (x + p[i * 2 + 2]) / 2 : x, hy = half ? (y + p[i * 2 + 3]) / 2 : y;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(hx, hy, w, 0, 7); ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
    }
    if (i % 2 === 0) {
      // casino chip markings
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = w * 0.22; ctx.setLineDash([w * 0.45, w * 0.55]);
      ctx.beginPath(); ctx.arc(x, y, w * 0.78, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.arc(x, y, w * 0.45, 0, 7); ctx.fill();
      if (c.b) ctx.shadowBlur = 25;
    }
  }
  ctx.shadowBlur = 0;
  // head and eyes
  const hx = p[0], hy = p[1], a = c.a;
  ctx.fillStyle = col; ctx.beginPath(); ctx.arc(hx, hy, w * 1.1, 0, 7); ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = mine ? '#fff' : 'rgba(0,0,0,0.4)'; ctx.stroke();
  for (const side of [-1, 1]) {
    const ex = hx + Math.cos(a) * w * 0.45 + Math.cos(a + side * Math.PI / 2) * w * 0.5, ey = hy + Math.sin(a) * w * 0.45 + Math.sin(a + side * Math.PI / 2) * w * 0.5;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, ey, w * 0.36, 0, 7); ctx.fill();
    ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(ex + Math.cos(a) * w * 0.14, ey + Math.sin(a) * w * 0.14, w * 0.18, 0, 7); ctx.fill();
  }
  ctx.font = `700 ${Math.max(13, w * 0.9)}px Inter, sans-serif`; ctx.textAlign = 'center';
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.strokeText(c.n, hx, hy - w * 2.2);
  ctx.fillStyle = mine ? '#ffe28a' : '#fff'; ctx.fillText(c.n, hx, hy - w * 2.2);
}
function drawMinimap(s, R, W, H, dpr) {
  const m = Math.min(130, canvas.clientWidth * 0.22) * dpr, cx = W - m / 2 - 14 * dpr, cy = H - m / 2 - 14 * dpr;
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.arc(cx, cy, m / 2, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(233,180,76,0.7)'; ctx.lineWidth = 2 * dpr; ctx.stroke();
  for (const [x, y, me] of s.heads) {
    ctx.fillStyle = me ? '#ffe28a' : 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.arc(cx + x / R * m / 2, cy + y / R * m / 2, (me ? 4 : 2) * dpr, 0, 7); ctx.fill();
  }
}

// ---------------------------------------------------------------- start
Party.kickHandler();
Party.boot({
  name: 'Coil Clash', emblem: '🪙', stage: () => $('stage'),
  onState,
  onEvent: { 'cl:s': onSnap, 'cl:ev': onEvents },
});
