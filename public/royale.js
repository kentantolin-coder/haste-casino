// Party Royale: the browser side. Runs your own bean (movement, jumps, dives, obstacles), draws every round
// on a canvas, and smooths everyone else's position from the server's 10-per-second updates.
const MODES = RS.MODES;
const TAU = Math.PI * 2;
let S = null, stageKey = '', roundKey = '', lay = null, announced = '', lastPhase = '';
const me = { prog: 0, x: 0, y: 0, z: 0, vz: 0, vx: 0, vy: 0, kx: 0, ky: 0, f: 0, walk: 0, dashReady: 0, stunUntil: 0, pitUntil: 0, spawnN: -1, flag: 0, tp: 0, layer: 1, wasOut: false, wasQ: false };
const net = new Map();       // tag -> { buf: [[t, x, y, z, f, flags]], walk, lx, ly }
let tiles = [[], []];        // when each tile drops (server time), per floor
let parts = [];              // particles
let coins = [];              // Coin Rush: [id, x, y]
let hooks = [];              // Hook Arena: hooks in flight
let craters = [];            // Meteor Shower: where meteors landed, to draw scorch marks
const keys = {};

// ---------- key bindings: each player picks their own, saved in this browser ----------
const ACTIONS = [['up', 'Move up'], ['down', 'Move down'], ['left', 'Move left'], ['right', 'Move right'], ['jump', 'Jump'], ['dive', 'Dive / hook']];
const DEFAULT_BINDS = { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], jump: ['Space', 'KeyK'], dive: ['ShiftLeft', 'KeyJ'] };
const BIND_KEY = 'haste-royale-keys';
function loadBinds() {
  try {
    const b = JSON.parse(localStorage.getItem(BIND_KEY) || 'null');
    if (b && ACTIONS.every(([a]) => Array.isArray(b[a]) && b[a].length === 2 && b[a].every(k => k === null || typeof k === 'string'))) return b;
  } catch { /* fall back to the defaults */ }
  return JSON.parse(JSON.stringify(DEFAULT_BINDS));
}
let binds = loadBinds(), capture = null;
const saveBinds = () => { try { localStorage.setItem(BIND_KEY, JSON.stringify(binds)); } catch { /* private mode */ } };
const held = a => binds[a].some(k => k && keys[k]);
const actionOf = code => (ACTIONS.find(([a]) => binds[a].includes(code)) || [])[0];
function keyName(code) {
  if (!code) return '—';
  const M = { Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt', AltRight: 'R-Alt', Enter: 'Enter', Tab: 'Tab', CapsLock: 'Caps', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\' };
  if (M[code]) return M[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
const keysHint = () => `${['up', 'left', 'down', 'right'].map(a => keyName(binds[a][0])).join('')} move · ${keyName(binds.jump[0])} jump · ${keyName(binds.dive[0])} dive`;
function controlsHTML() {
  return `<div class="ry-modal-card glass"><h2>⌨️ Controls</h2>
    <p class="muted small">Click a key, then press the new key. Backspace clears it, Esc cancels. Saved on this device only.</p>
    <table class="ry-binds">${ACTIONS.map(([a, n]) => `<tr><td>${n}</td>${[0, 1].map(i => `<td><button type="button" class="ry-bind ${capture && capture.a === a && capture.i === i ? 'wait' : ''}" data-bind="${a}" data-slot="${i}">${capture && capture.a === a && capture.i === i ? 'Press a key…' : esc(keyName(binds[a][i]))}</button></td>`).join('')}</tr>`).join('')}</table>
    <div class="ry-modal-btns"><button type="button" class="btn" id="ryBindReset">Reset to defaults</button><button type="button" class="btn primary" id="ryBindDone">Done</button></div></div>`;
}
function openControls() {
  let m = $('ryControls');
  if (!m) { m = document.createElement('div'); m.id = 'ryControls'; m.className = 'ry-modal'; document.body.appendChild(m); m.addEventListener('click', e => { if (e.target === m) closeControls(); }); }
  m.innerHTML = controlsHTML();
  m.querySelectorAll('[data-bind]').forEach(b => b.onclick = () => { capture = { a: b.dataset.bind, i: +b.dataset.slot }; openControls(); });
  $('ryBindReset').onclick = () => { binds = JSON.parse(JSON.stringify(DEFAULT_BINDS)); saveBinds(); capture = null; openControls(); refreshHints(); };
  $('ryBindDone').onclick = closeControls;
}
function closeControls() { capture = null; const m = $('ryControls'); if (m) m.remove(); refreshHints(); }
function refreshHints() {
  document.querySelectorAll('.ry-keys span').forEach(e => { e.textContent = keysHint(); });
  const h = $('ryHowKeys'); if (h) h.innerHTML = howKeysHTML();
}
function howKeysHTML() {
  const two = a => binds[a].filter(Boolean).map(k => `<kbd>${esc(keyName(k))}</kbd>`).join(' or ') || '<i>none</i>';
  return `<li><b>Move</b>: ${['up', 'left', 'down', 'right'].map(a => `<kbd>${esc(keyName(binds[a][0]))}</kbd>`).join('')} (or ${['up', 'left', 'down', 'right'].map(a => `<kbd>${esc(keyName(binds[a][1]))}</kbd>`).join('')}). On a phone, drag anywhere on the left side of the screen.</li>
    <li><b>Jump</b>: ${two('jump')} or the JUMP button. Jump over spinning bars and gaps.</li>
    <li><b>Dive</b>: ${two('dive')} or the DIVE button. A dive knocks nearby players back (in Hook Arena it throws your hook).</li>
    <li>Once you are out you can keep watching the rest of the tournament.</li>`;
}
const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
let jumpQ = false, diveQ = false, spect = null, sendAt = 0, lastFrame = performance.now(), shake = 0, flash = null;
const cam = { x: 0, y: 0, s: 1 };

// ---------- sound ----------
const sfx = {
  jump() { Party.tone(420, 0.08, 'sine', 0.06); Party.tone(640, 0.08, 'sine', 0.05, 0.05); },
  dive() { Party.tone(200, 0.12, 'triangle', 0.08); },
  hit() { Party.tone(140, 0.12, 'square', 0.05); Party.tone(90, 0.15, 'square', 0.04, 0.05); },
  boom() { for (let i = 0; i < 6; i++) Party.tone(80 - i * 8, 0.18, 'sawtooth', 0.07, i * 0.03); },
  out() { [440, 370, 311, 220].forEach((f, i) => Party.tone(f, 0.18, 'triangle', 0.08, i * 0.12)); },
  q() { [523, 659, 784, 1047].forEach((f, i) => Party.tone(f, 0.14, 'triangle', 0.08, i * 0.08)); },
  tick() { Party.tone(880, 0.05, 'square', 0.04); },
  go() { Party.tone(1047, 0.25, 'triangle', 0.1); Party.tone(1319, 0.25, 'triangle', 0.08, 0.05); },
  light(red) { red ? (Party.tone(220, 0.3, 'sawtooth', 0.06), Party.tone(165, 0.35, 'sawtooth', 0.05, 0.12)) : Party.tone(660, 0.15, 'sine', 0.07); },
};

// ---------- colours ----------
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const m = c => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k));
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}
const playerOf = tag => S && S.players.find(p => p.id === tag);

// ---------- beans ----------
function drawHat(c, hat, R, color, t, fx) {
  c.save();
  c.translate(0, -R * 1.5);
  c.lineWidth = 1.5;
  c.strokeStyle = 'rgba(0,0,0,.4)';
  const dome = (fill) => { c.fillStyle = fill; c.beginPath(); c.ellipse(0, 2, R * 0.62, R * 0.42, 0, Math.PI, 0); c.fill(); c.stroke(); };
  if (hat === 'cap') {
    dome('#e63946');
    c.fillStyle = '#b81d2a'; c.beginPath(); c.ellipse(fx * R * 0.55, 3, R * 0.45, R * 0.14, 0, 0, TAU); c.fill(); c.stroke();
  } else if (hat === 'beanie') {
    dome('#3a86ff');
    c.fillStyle = '#e8f0ff'; c.fillRect(-R * 0.62, -1, R * 1.24, 5);
    c.beginPath(); c.arc(0, -R * 0.45, R * 0.18, 0, TAU); c.fill(); c.stroke();
  } else if (hat === 'propeller') {
    dome('#ffd23f');
    c.fillStyle = '#555'; c.fillRect(-1, -R * 0.55, 2, R * 0.2);
    const a = t * 18;
    c.fillStyle = '#ff5a5a';
    c.beginPath(); c.ellipse(0, -R * 0.58, R * 0.55 * Math.abs(Math.cos(a)) + 2, 3, 0, 0, TAU); c.fill();
  } else if (hat === 'horns') {
    c.fillStyle = '#f1e9da';
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * R * 0.35, 4); c.quadraticCurveTo(s * R * 0.95, -2, s * R * 0.8, -R * 0.65); c.quadraticCurveTo(s * R * 0.6, -6, s * R * 0.15, 6); c.fill(); c.stroke(); }
  } else if (hat === 'bunny') {
    for (const s of [-1, 1]) {
      c.fillStyle = shade(color, 0.15); c.beginPath(); c.ellipse(s * R * 0.3, -R * 0.55, R * 0.18, R * 0.62, s * 0.18, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = '#ffb3d1'; c.beginPath(); c.ellipse(s * R * 0.3, -R * 0.55, R * 0.08, R * 0.42, s * 0.18, 0, TAU); c.fill();
    }
  } else if (hat === 'chef') {
    c.fillStyle = '#fff';
    c.fillRect(-R * 0.4, -R * 0.2, R * 0.8, R * 0.35);
    for (const [x, y, r] of [[-R * 0.3, -R * 0.4, R * 0.3], [R * 0.3, -R * 0.4, R * 0.3], [0, -R * 0.6, R * 0.34]]) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
  } else if (hat === 'flower') {
    c.translate(R * 0.45, 2);
    c.fillStyle = '#ff6fb5';
    for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(Math.cos(i * TAU / 5) * 5, Math.sin(i * TAU / 5) * 5, 4.2, 0, TAU); c.fill(); }
    c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(0, 0, 3.4, 0, TAU); c.fill();
  } else if (hat === 'halo') {
    c.strokeStyle = '#ffe27a'; c.lineWidth = 3; c.shadowColor = '#ffe27a'; c.shadowBlur = 8;
    c.beginPath(); c.ellipse(0, -R * 0.35 + Math.sin(t * 3) * 2, R * 0.5, R * 0.16, 0, 0, TAU); c.stroke();
  } else if (hat === 'tophat') {
    c.fillStyle = '#22222a';
    c.beginPath(); c.ellipse(0, 3, R * 0.7, R * 0.16, 0, 0, TAU); c.fill();
    c.fillRect(-R * 0.4, -R * 0.75, R * 0.8, R * 0.78);
    c.fillStyle = '#c0392b'; c.fillRect(-R * 0.4, -R * 0.12, R * 0.8, 4);
  } else if (hat === 'crown') {
    c.fillStyle = '#ffd23f'; c.shadowColor = '#ffd23f'; c.shadowBlur = 10;
    c.beginPath(); c.moveTo(-R * 0.5, 4); c.lineTo(-R * 0.55, -R * 0.45); c.lineTo(-R * 0.25, -R * 0.15); c.lineTo(0, -R * 0.6); c.lineTo(R * 0.25, -R * 0.15); c.lineTo(R * 0.55, -R * 0.45); c.lineTo(R * 0.5, 4); c.closePath(); c.fill();
  }
  c.restore();
}

// ---------- people ----------
// What each hero wears. col is the player's accent colour, skin their skin tone.
function heroLook(h, col, skin) {
  const L = { skin, shirt: col, pants: '#2d3a5a', shoes: '#f4f1de', hair: '#4a2f1f', sleeve: col, legs: true };
  if (h === 'knight') Object.assign(L, { shirt: '#b9c2cf', sleeve: '#a3adbb', pants: '#7f8a99', shoes: '#5c6573', hair: null, cape: col });
  else if (h === 'ninja') Object.assign(L, { shirt: '#22232b', sleeve: '#22232b', pants: '#22232b', shoes: '#15161b', hair: '#22232b', belt: col });
  else if (h === 'wizard') Object.assign(L, { shirt: col, sleeve: col, pants: shade(col, -0.25), shoes: '#4b3621', hair: '#e8e4dc', robe: true });
  else if (h === 'pirate') Object.assign(L, { shirt: '#f4f1de', stripes: col, sleeve: '#f4f1de', pants: '#3b2a1c', shoes: '#1d1410', hair: '#2b1b12' });
  else if (h === 'robot') Object.assign(L, { skin: '#aab4c0', shirt: '#8e99a8', sleeve: '#7b8696', pants: '#6b7584', shoes: '#4b5360', hair: null, panel: col });
  else if (h === 'viking') Object.assign(L, { shirt: col, sleeve: col, vest: '#7a5a3a', pants: '#5a4632', shoes: '#3b2a1c', hair: '#c4602a', beard: '#c4602a' });
  else if (h === 'astronaut') Object.assign(L, { shirt: '#eef1f5', sleeve: '#e1e6ec', pants: '#e1e6ec', shoes: '#9aa3ae', hair: null, panel: col });
  else if (h === 'ranger') Object.assign(L, { shirt: '#4f6b3a', sleeve: '#4f6b3a', pants: '#5b4a33', shoes: '#3b2a1c', hair: '#6b4a2a', hood: col });
  return L;
}

// b: { x, y, z, f, color, hat, hero, skin, walk, run, me, bomb, alpha, scale, stun, t }
function drawBean(c, b) {
  const s = b.scale || 1, R = RS.R * s, air = Math.min(0.5, b.z / 90), t = b.t || 0;
  const hero = b.hero || 'runner', L = heroLook(hero, b.color, b.skin || RS.SKINS[1]);
  c.save();
  c.globalAlpha = b.alpha == null ? 1 : b.alpha;
  c.fillStyle = 'rgba(0,0,0,.28)';
  c.beginPath(); c.ellipse(b.x, b.y + R * 0.1, R * 0.8 * (1 - air), R * 0.36 * (1 - air), 0, 0, TAU); c.fill();
  if (b.me) { c.strokeStyle = 'rgba(255,226,122,.85)'; c.lineWidth = 2.5; c.beginPath(); c.ellipse(b.x, b.y + R * 0.1, R * 1.15, R * 0.55, 0, 0, TAU); c.stroke(); }
  c.translate(b.x, b.y - b.z * s);
  const fx = Math.cos(b.f), fy = Math.sin(b.f);
  const side = Math.abs(fx) > 0.6, dir = fx >= 0 ? 1 : -1, back = !side && fy < 0;
  const w = b.walk || 0, amp = b.run ? 1 : 0, sw = Math.sin(w) * amp, inAir = b.z > 3;
  const bob = amp * Math.abs(Math.cos(w)) * 1.6 * s;
  c.translate(0, -bob);
  c.lineCap = 'round'; c.lineJoin = 'round';
  const outline = 'rgba(0,0,0,.35)';
  const limb = (x1, y1, x2, y2, col, wd, kx = 0) => {
    c.strokeStyle = outline; c.lineWidth = wd + 2 * s; c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo((x1 + x2) / 2 + kx, (y1 + y2) / 2, x2, y2); c.stroke();
    c.strokeStyle = col; c.lineWidth = wd; c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo((x1 + x2) / 2 + kx, (y1 + y2) / 2, x2, y2); c.stroke();
  };
  const hipY = -R * 0.95, shY = -R * 1.9, headY = -R * 2.42, hr = R * 0.46;
  const bodyW = side ? R * 0.52 : R * 0.8;
  // cape or hood cloth behind the body
  if (L.cape || L.hood) {
    const cl = L.cape || L.hood, sway = Math.sin(t * 4 + w) * 2 * s - (side ? dir * (amp * 5 + 2) * s : 0);
    c.fillStyle = shade(cl, -0.15); c.strokeStyle = outline; c.lineWidth = 1.5 * s;
    c.beginPath(); c.moveTo(-bodyW * 0.55, shY); c.lineTo(bodyW * 0.55, shY); c.lineTo(bodyW * 0.75 + sway, hipY + R * (L.cape ? 0.55 : 0.2)); c.lineTo(-bodyW * 0.75 + sway, hipY + R * (L.cape ? 0.55 : 0.2)); c.closePath();
    if (back || side) { c.fill(); c.stroke(); }
  }
  // legs and feet
  const legW = R * 0.27;
  const legs = [-1, 1].map(k => {
    let hx, fx2, fy2, knee = 0;
    if (inAir) { hx = side ? 0 : k * R * 0.18; fx2 = side ? dir * (k > 0 ? R * 0.35 : -R * 0.1) : k * R * 0.3; fy2 = -R * 0.3; knee = side ? dir * R * 0.25 : k * R * 0.12; }
    else if (side) { hx = 0; fx2 = dir * k * sw * R * 0.5; fy2 = -Math.max(0, k * Math.cos(w) * amp) * R * 0.2; knee = dir * R * 0.12 * amp; }
    else { hx = k * R * 0.18; fx2 = k * R * 0.22; fy2 = -Math.max(0, k * sw) * R * 0.25; }
    return { k, hx, fx2, fy2, knee };
  });
  if (!L.robe || true) {
    for (const g of legs.sort((a, b2) => (side ? (a.k * sw) - (b2.k * sw) : 0))) {
      limb(g.hx, hipY, g.fx2, g.fy2 - R * 0.05, L.pants, legW, g.knee);
      c.fillStyle = L.shoes; c.strokeStyle = outline; c.lineWidth = 1.2 * s;
      c.beginPath(); c.ellipse(g.fx2 + (side ? dir * R * 0.08 : 0), g.fy2 - R * 0.02, side ? R * 0.2 : R * 0.15, R * 0.1, 0, 0, TAU); c.fill(); c.stroke();
    }
  }
  // arms: swing against the legs, up in the air when jumping, flailing when hit
  const arm = k => {
    const sx = side ? 0 : k * bodyW * 0.55;
    let hx, hy;
    if (b.stun) { hx = sx + k * R * 0.5; hy = shY - R * 0.5 + Math.sin(t * 30 + k) * R * 0.2; }
    else if (inAir) { hx = side ? dir * R * 0.35 * k : sx + k * R * 0.35; hy = shY - R * 0.55; }
    else if (side) { hx = -dir * k * sw * R * 0.45; hy = shY + R * 0.72; }
    else { hx = sx + k * R * 0.12; hy = shY + R * 0.75 + (k * sw) * R * 0.12; }
    return { sx, hx, hy };
  };
  const drawArm = k => { const a = arm(k); limb(a.sx, shY + R * 0.08, a.hx, a.hy, L.sleeve, R * 0.22, side ? -dir * R * 0.08 : 0); c.fillStyle = hero === 'robot' || hero === 'astronaut' || hero === 'knight' ? L.shoes : L.skin; c.beginPath(); c.arc(a.hx, a.hy, R * 0.13, 0, TAU); c.fill(); };
  if (side) drawArm(-1); // far arm behind
  // torso
  c.fillStyle = L.shirt; c.strokeStyle = outline; c.lineWidth = 1.6 * s;
  if (L.robe) { c.beginPath(); c.moveTo(-bodyW * 0.5, shY); c.lineTo(bodyW * 0.5, shY); c.lineTo(bodyW * 0.8, -R * 0.25); c.lineTo(-bodyW * 0.8, -R * 0.25); c.closePath(); c.fill(); c.stroke(); }
  else { c.beginPath(); c.roundRect(-bodyW / 2, shY, bodyW, hipY - shY + R * 0.12, R * 0.22); c.fill(); c.stroke(); }
  if (L.stripes) { c.save(); c.clip(); c.fillStyle = L.stripes; for (let y = shY + R * 0.15; y < hipY; y += R * 0.26) c.fillRect(-bodyW, y, bodyW * 2, R * 0.1); c.restore(); }
  if (L.vest) { c.fillStyle = L.vest; c.fillRect(-bodyW / 2, shY + R * 0.05, bodyW * (side ? 1 : 0.28), hipY - shY); if (!side) c.fillRect(bodyW / 2 - bodyW * 0.28, shY + R * 0.05, bodyW * 0.28, hipY - shY); }
  if (L.panel && !back) { c.fillStyle = L.panel; c.beginPath(); c.roundRect(-bodyW * 0.28 + (side ? dir * R * 0.08 : 0), shY + R * 0.25, bodyW * 0.56, R * 0.35, 3 * s); c.fill(); c.fillStyle = 'rgba(255,255,255,.6)'; c.fillRect(-bodyW * 0.18 + (side ? dir * R * 0.08 : 0), shY + R * 0.33, bodyW * 0.12, R * 0.08); }
  if (L.belt) { c.fillStyle = L.belt; c.fillRect(-bodyW / 2, hipY - R * 0.18, bodyW, R * 0.14); }
  if (hero === 'runner' && !back && !side) { c.fillStyle = 'rgba(255,255,255,.85)'; c.font = `900 ${Math.round(R * 0.42)}px Inter, sans-serif`; c.textAlign = 'center'; c.fillText('★', 0, shY + R * 0.6); }
  if (L.cape && !back && !side) { c.fillStyle = L.cape; for (const k of [-1, 1]) { c.beginPath(); c.arc(k * bodyW * 0.45, shY + R * 0.08, R * 0.13, 0, TAU); c.fill(); } }
  if (hero === 'ranger' && (back || side)) { c.fillStyle = '#7a4b22'; c.fillRect(-R * 0.1 - (side ? dir * R * 0.2 : 0), shY - R * 0.15, R * 0.2, R * 0.75); c.fillStyle = '#e63946'; c.fillRect(-R * 0.08 - (side ? dir * R * 0.2 : 0), shY - R * 0.28, R * 0.06, R * 0.16); c.fillRect(R * 0.02 - (side ? dir * R * 0.2 : 0), shY - R * 0.3, R * 0.06, R * 0.18); }
  if (!side) { drawArm(-1); drawArm(1); } else drawArm(1);
  // neck and head
  const hx = side ? dir * R * 0.05 : 0;
  c.fillStyle = L.skin; c.fillRect(hx - R * 0.1, shY - R * 0.2, R * 0.2, R * 0.25);
  if (hero === 'robot') {
    c.fillStyle = '#b7c0cc'; c.strokeStyle = outline; c.lineWidth = 1.6 * s;
    c.beginPath(); c.roundRect(hx - hr, headY - hr * 0.9, hr * 2, hr * 1.8, hr * 0.35); c.fill(); c.stroke();
    if (!back) { c.fillStyle = '#1d2733'; c.beginPath(); c.roundRect(hx - hr * 0.75 + (side ? dir * hr * 0.25 : 0), headY - hr * 0.45, hr * (side ? 1.1 : 1.5), hr * 0.8, hr * 0.2); c.fill();
      c.fillStyle = b.stun ? '#ff5a5a' : '#5affd2'; for (const k of side ? [1] : [-1, 1]) { c.beginPath(); c.arc(hx + (side ? dir * hr * 0.35 : k * hr * 0.32), headY - hr * 0.05, hr * 0.13, 0, TAU); c.fill(); } }
    c.strokeStyle = '#555'; c.lineWidth = 2 * s; c.beginPath(); c.moveTo(hx, headY - hr * 0.9); c.lineTo(hx, headY - hr * 1.5); c.stroke();
    c.fillStyle = Math.sin(t * 6) > 0 ? L.panel : shade(L.panel, 0.5); c.beginPath(); c.arc(hx, headY - hr * 1.6, hr * 0.2, 0, TAU); c.fill();
  } else {
    c.fillStyle = L.skin; c.strokeStyle = outline; c.lineWidth = 1.6 * s;
    c.beginPath(); c.arc(hx, headY, hr, 0, TAU); c.fill(); c.stroke();
    // hair
    if (L.hair) {
      c.fillStyle = L.hair;
      if (back) { c.beginPath(); c.arc(hx, headY, hr, 0, TAU); c.fill(); }
      else if (side) { c.beginPath(); if (dir > 0) c.arc(hx, headY, hr, Math.PI * 0.7, Math.PI * 1.9); else c.arc(hx, headY, hr, Math.PI * 1.1, Math.PI * 2.3); c.closePath(); c.fill(); }
      else { c.beginPath(); c.arc(hx, headY - hr * 0.12, hr * 0.98, Math.PI * 1.02, Math.PI * 1.98); c.closePath(); c.fill(); }
    }
    // face
    if (!back) {
      const ex = side ? [hx + dir * hr * 0.45] : [hx - hr * 0.36 + fx * hr * 0.15, hx + hr * 0.36 + fx * hr * 0.15], ey = headY + hr * 0.05;
      const ninja = hero === 'ninja';
      if (ninja) { c.fillStyle = '#22232b'; c.beginPath(); c.arc(hx, headY, hr, 0, TAU); c.fill(); c.fillStyle = L.skin; c.beginPath(); c.roundRect(hx - hr * 0.8 + (side ? dir * hr * 0.4 : 0), ey - hr * 0.25, hr * (side ? 0.8 : 1.6), hr * 0.45, hr * 0.2); c.fill(); }
      for (const x of ex) {
        if (b.stun) { c.strokeStyle = '#1b1b1b'; c.lineWidth = 1.6 * s; c.beginPath(); c.moveTo(x - hr * 0.13, ey - hr * 0.13); c.lineTo(x + hr * 0.13, ey + hr * 0.13); c.moveTo(x + hr * 0.13, ey - hr * 0.13); c.lineTo(x - hr * 0.13, ey + hr * 0.13); c.stroke(); }
        else { c.fillStyle = '#1b1b1b'; c.beginPath(); c.ellipse(x, ey, hr * 0.11, hr * 0.15, 0, 0, TAU); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.arc(x + hr * 0.04, ey - hr * 0.05, hr * 0.04, 0, TAU); c.fill(); }
      }
      if (hero === 'pirate') { c.fillStyle = '#111'; const px = side ? ex[0] : ex[1]; c.beginPath(); c.arc(px, ey, hr * 0.2, 0, TAU); c.fill(); c.strokeStyle = '#111'; c.lineWidth = 1.2 * s; c.beginPath(); c.moveTo(hx - hr, headY - hr * 0.35); c.lineTo(hx + hr, headY - hr * 0.1); c.stroke(); }
      if (!ninja) {
        c.strokeStyle = 'rgba(80,30,20,.8)'; c.lineWidth = 1.3 * s; c.beginPath();
        const mx = side ? hx + dir * hr * 0.5 : hx + fx * hr * 0.15;
        if (b.stun || inAir) c.arc(mx, headY + hr * 0.45, hr * 0.12, 0, TAU); else c.arc(mx, headY + hr * 0.3, hr * 0.2, 0.2 * Math.PI, 0.8 * Math.PI);
        c.stroke();
        if (!side) { c.fillStyle = 'rgba(255,120,140,.35)'; for (const k of [-1, 1]) { c.beginPath(); c.arc(hx + k * hr * 0.55, headY + hr * 0.3, hr * 0.14, 0, TAU); c.fill(); } }
      }
      if (L.beard || hero === 'wizard') { c.fillStyle = L.beard || '#e8e4dc'; c.beginPath(); c.moveTo(hx - hr * (side ? 0.1 : 0.6) + (side ? dir * hr * 0.2 : 0), headY + hr * 0.45); c.quadraticCurveTo(hx + (side ? dir * hr * 0.5 : 0), headY + hr * (hero === 'wizard' ? 1.9 : 1.4), hx + hr * (side ? 0.1 : 0.6) + (side ? dir * hr * 0.6 : 0), headY + hr * 0.45); c.fill(); }
    }
    // headgear
    c.strokeStyle = outline; c.lineWidth = 1.5 * s;
    if (hero === 'knight') {
      c.fillStyle = '#c9d1dc'; c.beginPath(); c.arc(hx, headY - hr * 0.05, hr * 1.05, Math.PI, 0); c.lineTo(hx + hr * 1.05, headY + hr * 0.6); c.lineTo(hx - hr * 1.05, headY + hr * 0.6); c.closePath(); c.fill(); c.stroke();
      if (!back) { c.fillStyle = '#1d2733'; c.fillRect(hx - hr * (side ? 0.1 : 0.75) + (side ? dir * hr * 0.3 : 0), headY - hr * 0.05, hr * (side ? 0.8 : 1.5), hr * 0.22); }
      c.fillStyle = b.color; c.beginPath(); c.ellipse(hx - (side ? dir * hr * 0.4 : 0), headY - hr * 1.2, hr * (side ? 0.6 : 0.25), hr * 0.35, side ? -dir * 0.4 : 0, 0, TAU); c.fill();
    } else if (hero === 'ninja') {
      c.fillStyle = L.belt; c.fillRect(hx - hr, headY - hr * 0.55, hr * 2, hr * 0.22);
      const tail = side ? -dir : 1; c.beginPath(); c.moveTo(hx + tail * hr * 0.8, headY - hr * 0.45); c.lineTo(hx + tail * hr * (1.7 + Math.sin(t * 8) * 0.15), headY - hr * (0.2 + Math.sin(t * 6) * 0.15)); c.lineTo(hx + tail * hr * 0.8, headY - hr * 0.3); c.fill();
    } else if (hero === 'wizard') {
      c.fillStyle = b.color; c.beginPath(); c.ellipse(hx, headY - hr * 0.55, hr * 1.25, hr * 0.28, 0, 0, TAU); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(hx - hr * 0.75, headY - hr * 0.6); c.quadraticCurveTo(hx + hr * 0.2, headY - hr * 1.8, hx - (side ? dir : 1) * hr * 0.4, headY - hr * 2.4); c.lineTo(hx + hr * 0.75, headY - hr * 0.6); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#ffe27a'; c.font = `${Math.round(hr * 0.6)}px serif`; c.textAlign = 'center'; c.fillText('★', hx, headY - hr * 0.9);
    } else if (hero === 'pirate') {
      c.fillStyle = b.color; c.beginPath(); c.arc(hx, headY - hr * 0.1, hr * 1.02, Math.PI * 1.05, Math.PI * 1.95); c.closePath(); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(hx - (side ? dir : 1) * hr * 0.9, headY - hr * 0.3); c.lineTo(hx - (side ? dir : 1) * hr * 1.45, headY - hr * 0.05); c.lineTo(hx - (side ? dir : 1) * hr * 1.3, headY + hr * 0.25); c.closePath(); c.fill();
    } else if (hero === 'viking') {
      c.fillStyle = '#9aa3ae'; c.beginPath(); c.arc(hx, headY - hr * 0.1, hr * 1.02, Math.PI, 0); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#f1e9da';
      for (const k of side ? [-dir] : [-1, 1]) { c.beginPath(); c.moveTo(hx + k * hr * 0.75, headY - hr * 0.45); c.quadraticCurveTo(hx + k * hr * 1.6, headY - hr * 0.7, hx + k * hr * 1.35, headY - hr * 1.6); c.quadraticCurveTo(hx + k * hr * 1.15, headY - hr * 0.8, hx + k * hr * 0.55, headY - hr * 0.75); c.fill(); c.stroke(); }
    } else if (hero === 'astronaut') {
      c.fillStyle = 'rgba(160,200,255,.28)'; c.strokeStyle = '#d9dee5'; c.lineWidth = 3 * s; c.beginPath(); c.arc(hx, headY, hr * 1.3, 0, TAU); c.fill(); c.stroke();
      c.fillStyle = 'rgba(255,255,255,.55)'; c.beginPath(); c.ellipse(hx - hr * 0.5, headY - hr * 0.6, hr * 0.3, hr * 0.15, -0.6, 0, TAU); c.fill();
      c.fillStyle = L.panel; c.beginPath(); c.arc(hx + hr * 1.2, headY - hr * 0.4, hr * 0.15, 0, TAU); c.fill();
    } else if (hero === 'ranger') {
      c.fillStyle = L.hood; c.beginPath(); c.arc(hx, headY - hr * 0.05, hr * 1.12, Math.PI * 0.9, Math.PI * 2.1); c.quadraticCurveTo(hx + hr * 0.3, headY - hr * 1.7, hx - (side ? dir : 0.3) * hr * 0.9, headY - hr * 1.5); c.closePath(); c.fill(); c.stroke();
      if (!back) { c.fillStyle = L.skin; c.beginPath(); c.arc(hx + (side ? dir * hr * 0.35 : 0), headY + hr * 0.12, hr * 0.62, 0, TAU); c.fill();
        c.fillStyle = '#1b1b1b'; for (const x of side ? [hx + dir * hr * 0.55] : [hx - hr * 0.25, hx + hr * 0.25]) { c.beginPath(); c.ellipse(x, headY + hr * 0.05, hr * 0.1, hr * 0.14, 0, 0, TAU); c.fill(); } }
    } else if (hero === 'runner') {
      c.save(); c.translate(hx, headY - hr * 0.55 + R * 0.95 * 1.5); drawHat(c, b.hat, R * 0.95, b.color, t, side ? dir : fx); c.restore();
    }
  }
  if (b.bomb) {
    const y = -R * 3.6, pulse = 1.35 + Math.sin(t * 14) * 0.1;
    c.save(); c.translate(0, y); c.scale(pulse, pulse);
    c.fillStyle = '#1d1d24'; c.beginPath(); c.arc(0, 0, R * 0.55, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.arc(-R * 0.18, -R * 0.2, R * 0.15, 0, TAU); c.fill();
    c.strokeStyle = '#c8a46b'; c.lineWidth = 2; c.beginPath(); c.moveTo(R * 0.25, -R * 0.45); c.quadraticCurveTo(R * 0.5, -R * 0.9, R * 0.15, -R * 1.0); c.stroke();
    c.fillStyle = Math.sin(t * 40) > 0 ? '#ffd23f' : '#ff5a3a'; c.beginPath(); c.arc(R * 0.15, -R * 1.02, 3.2, 0, TAU); c.fill();
    c.restore();
  }
  c.lineCap = 'butt'; c.lineJoin = 'miter';
  c.restore();
}

function drawName(c, x, y, z, name, mine, extra = '', bomb = false) {
  const t = name + extra;
  if (bomb) y -= 30;
  c.font = `700 ${mine ? 13 : 11}px Inter, sans-serif`;
  c.textAlign = 'center';
  const w = c.measureText(t).width + 10, ty = y - z - RS.R * 3.55;
  c.fillStyle = mine ? 'rgba(233,180,76,.92)' : 'rgba(10,8,6,.55)';
  c.beginPath(); c.roundRect(x - w / 2, ty - 12, w, 16, 8); c.fill();
  c.fillStyle = mine ? '#1d1206' : '#fff';
  c.fillText(t, x, ty + 0.5);
  if (mine) { c.fillStyle = '#ffe27a'; c.beginPath(); c.moveTo(x - 5, ty + 5); c.lineTo(x + 5, ty + 5); c.lineTo(x, ty + 10); c.fill(); }
}

// ---------- particles ----------
function burst(x, y, color, n = 18, speed = 220, size = 5, life = 0.8) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, v = speed * (0.4 + Math.random() * 0.8);
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color, size: size * (0.6 + Math.random() * 0.8) });
  }
}
function textPop(x, y, text, color = '#fff') { parts.push({ x, y, vx: 0, vy: -60, life: 1.2, max: 1.2, text, color, size: 18 }); }

// ---------- networking ----------
function onPos({ t, p, c }) {
  for (const e of p) {
    let n = net.get(e[0]);
    if (!n) net.set(e[0], n = { buf: [], walk: 0 });
    n.buf.push([t, e[1], e[2], e[3], e[4] / 100, e[5], e[6] || 0]);
    if (n.buf.length > 24) n.buf.shift();
    if (S && S.me && e[0] === S.me.id) { me.flag = e[5]; me.prog = e[6] || 0; }
  }
  if (c) coins = c;
}
function sample(tag, rt) {
  const n = net.get(tag);
  if (!n || !n.buf.length) return null;
  const b = n.buf;
  if (rt <= b[0][0]) return b[0];
  for (let i = b.length - 1; i >= 0; i--) {
    if (b[i][0] <= rt) {
      const a = b[i], c = b[i + 1];
      if (!c) return a;
      const k = (rt - a[0]) / Math.max(1, c[0] - a[0]);
      let df = c[4] - a[4]; if (df > Math.PI) df -= TAU; if (df < -Math.PI) df += TAU;
      return [rt, a[1] + (c[1] - a[1]) * k, a[2] + (c[2] - a[2]) * k, a[3] + (c[3] - a[3]) * k, a[4] + df * k, c[5], c[6]];
    }
  }
  return b[b.length - 1];
}

// ---------- round state ----------
const inPlay = () => S && S.phase === 'play' && S.me && S.me.inRound && !(me.flag & 2) && !S.me.out;
function setupRound(v) {
  const r = v.round;
  const key = v.roundNo + ':' + r.seed;
  if (key !== roundKey) {
    roundKey = key;
    lay = RS.layout(r.mode, r.seed);
    tiles = [new Array(RS.hexes.length).fill(0), new Array(RS.hexes.length).fill(0)];
    parts = []; coins = []; craters = []; hooks = []; me.prog = 0; net.clear(); spect = null; me.flag = 0; me.wasOut = false; me.wasQ = false; me.layer = 1;
  }
  if (r.fall) for (let l = 0; l < 2; l++) r.fall[l].forEach((t, i) => { if (t) tiles[l][i] = t; });
  if (v.me && v.me.spawn.n !== me.spawnN) {
    me.spawnN = v.me.spawn.n;
    Object.assign(me, { x: v.me.spawn.x, y: v.me.spawn.y, z: 0, vz: 0, vx: 0, vy: 0, kx: 0, ky: 0, stunUntil: 0, pitUntil: 0 });
    me.f = (r.mode === 'lights' || r.mode === 'obstacle' || r.mode === 'glass' || r.mode === 'run') ? 0 : r.mode === 'avalanche' ? -Math.PI / 2 : Math.atan2(lay.h / 2 - me.y, lay.w / 2 - me.x);
  }
}

// ---------- simulation of your own bean ----------
function simulate(dt, st) {
  const r = S.round, now = performance.now();
  const active = inPlay();
  const playing = active && S.phase === 'play';
  let ix = 0, iy = 0;
  if (held('left')) ix -= 1;
  if (held('right')) ix += 1;
  if (held('up')) iy -= 1;
  if (held('down')) iy += 1;
  if (joy.id != null) { ix = joy.x; iy = joy.y; }
  const mag = Math.hypot(ix, iy);
  if (mag > 1) { ix /= mag; iy /= mag; }
  const free = playing && now >= me.stunUntil && now >= me.pitUntil;
  const spd = RS.SPEED * ((me.flag & 1) ? 1.12 : 1);
  const tx = free ? ix * spd : 0, ty = free ? iy * spd : 0;
  const k = Math.min(1, dt * (me.z > 0 ? 5 : 12));
  me.vx += (tx - me.vx) * k; me.vy += (ty - me.vy) * k;
  const decay = Math.exp(-dt * 3.4);
  me.kx *= decay; me.ky *= decay;
  if (diveQ && free && now >= me.dashReady) {
    me.dashReady = now + (r.mode === 'hook' ? 1100 : r.mode === 'pixel' ? 250 : RS.DASH_CD);
    if (r.mode !== 'hook' && r.mode !== 'pixel') { me.kx += Math.cos(me.f) * RS.DASH * 0.8; me.ky += Math.sin(me.f) * RS.DASH * 0.8; burst(me.x, me.y, 'rgba(255,255,255,.7)', 8, 120, 4, 0.4); }
    Party.emit('ry:act');
    if (r.mode === 'hook') Party.tone(500, 0.08, 'triangle', 0.05); else if (r.mode !== 'pixel') sfx.dive();
  }
  if (jumpQ && free && me.z === 0) { me.vz = RS.JUMP_V; sfx.jump(); }
  jumpQ = diveQ = false;
  if (!playing) { me.vx = me.vy = me.kx = me.ky = 0; }
  me.vz -= RS.GRAV * dt;
  me.z = Math.max(0, me.z + me.vz * dt);
  if (me.z === 0) me.vz = Math.max(0, me.vz);
  if (now < me.pitUntil) return;
  me.x += (me.vx + me.kx) * dt;
  me.y += (me.vy + me.ky) * dt;
  const sp = Math.hypot(me.vx, me.vy);
  if (sp > 25) me.f = Math.atan2(me.vy, me.vx);
  me.walk += sp * dt * 0.06;
  if (sp < 25) me.walk *= 0.8;
  if (!playing) return;

  // world edges and obstacles
  const R = RS.R;
  if (r.mode === 'avalanche' && me.z === 0) me.y += RS.AVA.slide * dt;
  if (lay.open) { me.x = Math.max(-150, Math.min(lay.w + 150, me.x)); me.y = Math.max(-150, Math.min(lay.h + 150, me.y)); }
  else { me.x = Math.max(R, Math.min(lay.w - R, me.x)); me.y = Math.max(R, Math.min(lay.h - R, me.y)); }
  if (r.mode === 'bomb') for (const p of lay.pillars) {
    const dx = me.x - p.x, dy = me.y - p.y, d = Math.hypot(dx, dy);
    if (d < p.r + R) { me.x = p.x + dx / d * (p.r + R); me.y = p.y + dy / d * (p.r + R); }
  }
  if (r.mode === 'run') {
    const ev = RS.runCollide(lay.track, me);
    if (ev === 'hit' && now > me.stunUntil + 200) { me.stunUntil = now + 260; me.vx = 0; me.kx = Math.min(0, me.kx); sfx.hit(); shake = 5; }
  }
  if (r.mode === 'obstacle') {
    const ev = RS.courseCollide(lay.course, me, st - r.t0);
    if (ev === 'hit' && now > me.stunUntil + 200) { me.stunUntil = now + 320; sfx.hit(); shake = 6; }
    if (ev === 'bump') Party.tone(300, 0.06, 'sine', 0.05);
    if (ev === 'pit') {
      me.pitUntil = now + 800; sfx.out();
      setTimeout(() => {
        const fl = lay.course.flags.filter(x => x <= me.x + 1).pop() || 60;
        Object.assign(me, { x: fl, y: 250 + Math.random() * 200, kx: 0, ky: 0, vx: 0, vy: 0, z: 0 });
        me.tp = 1;
      }, 800);
    }
  }
  // gently push away from other beans on your floor
  const rt = st - 130;
  for (const [tag, n] of net) {
    if (tag === S.me.id) continue;
    const s = sample(tag, rt);
    if (!s || (s[5] & 2) || (s[5] & 8) !== (me.flag & 8)) continue;
    const dx = me.x - s[1], dy = me.y - s[2], d = Math.hypot(dx, dy);
    if (d > 0 && d < R * 2 && Math.abs(me.z - s[3]) < 20) { const push = (R * 2 - d) * 0.5; me.x += dx / d * push; me.y += dy / d * push; }
  }
}

function send(st) {
  if (!S || !S.me || !S.me.inRound || (me.flag & 2) || S.phase !== 'play') return;
  const now = performance.now();
  if (now - sendAt < 66) return;
  sendAt = now;
  Party.emit('ry:pos', [Math.round(me.x * 10) / 10, Math.round(me.y * 10) / 10, Math.round(me.z), Math.round(me.f * 100) / 100, me.tp ? 1 : 0]);
  me.tp = 0;
}

// ---------- drawing the worlds ----------
function hexPath(c, x, y, r) {
  c.beginPath();
  for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  c.closePath();
}
const TILE_COLORS = ['#ff6fb5', '#ffd23f', '#2ec4b6', '#8e6cff', '#ff9f1c', '#7bd35a', '#3a86ff', '#ff5a5a'];
function drawTiles(c, layer, st, dim) {
  const L = tiles[layer];
  for (let i = 0; i < RS.hexes.length; i++) {
    const h = RS.hexes[i], fall = L[i];
    let x = h.x, y = h.y, sc = 1, alpha = 1;
    if (fall) {
      const left = fall - st;
      if (left > 0) { const j = (1 - left / 650) * 3; x += (Math.random() - 0.5) * j; y += (Math.random() - 0.5) * j; }
      else { const k = -left / 450; if (k >= 1) continue; sc = 1 - k * 0.55; alpha = 1 - k; y += k * 30; }
    }
    const col = layer === 1 ? TILE_COLORS[(h.ring + (h.q & 1)) % TILE_COLORS.length] : ['#5a4aa8', '#4a3d93', '#3f3480'][h.ring % 3];
    c.globalAlpha = alpha * (dim ? 0.5 : 1);
    hexPath(c, x, y + 9, (RS.HEX - 3) * sc); c.fillStyle = shade(col, -0.45); c.fill();
    hexPath(c, x, y, (RS.HEX - 3) * sc);
    c.fillStyle = fall && fall > st ? shade(col, 0.35) : col; c.fill();
    c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 2; c.stroke();
    hexPath(c, x, y - 3, (RS.HEX - 16) * sc); c.fillStyle = 'rgba(255,255,255,.12)'; c.fill();
  }
  c.globalAlpha = 1;
}

// a stand full of cheering beans along one side of a field
function stands(c, x0, x1, y, dir, st) {
  const rows = 4;
  c.fillStyle = '#4a3a2c'; c.fillRect(x0, dir < 0 ? y - rows * 34 - 16 : y, x1 - x0, rows * 34 + 16);
  for (let k = 0; k < rows; k++) { c.fillStyle = k % 2 ? '#5d4a38' : '#6b5642'; c.fillRect(x0, dir < 0 ? y - (k + 1) * 34 : y + 8 + k * 34, x1 - x0, 30); }
  for (let x = x0 + 20, i = 0; x < x1 - 10; x += 38, i++) for (let k = 0; k < rows; k++) {
    if ((i * 7 + k * 13) % 5 === 0) continue;
    const col = RS.COLORS[(i * 3 + k * 5) % RS.COLORS.length], hop = Math.max(0, Math.sin(st / 180 + i * 1.7 + k)) * 5;
    const yy = (dir < 0 ? y - (k + 1) * 34 + 12 : y + 8 + k * 34 + 12) - hop;
    c.fillStyle = col; c.beginPath(); c.ellipse(x + (k % 2) * 16, yy, 10, 12, 0, 0, TAU); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x + (k % 2) * 16 - 3, yy - 3, 2.4, 0, TAU); c.arc(x + (k % 2) * 16 + 3, yy - 3, 2.4, 0, TAU); c.fill();
  }
}

function drawLights(c, st, r) {
  const L = RS.lightAt(lay.sched, st - (r.t0 || st));
  c.fillStyle = '#2f6b2a'; c.fillRect(-800, -800, lay.w + 1600, lay.h + 1600);
  for (let x = 0; x < lay.w; x += 100) { c.fillStyle = (x / 100) % 2 ? '#5cb54a' : '#53aa42'; c.fillRect(x, 0, 100, lay.h); }
  c.fillStyle = '#e8d6a8'; c.fillRect(0, 0, 300, lay.h);
  c.fillStyle = 'rgba(0,0,0,.08)'; for (let y = 0; y < lay.h; y += 60) c.fillRect(0, y, 300, 30);
  c.fillStyle = '#fff'; c.fillRect(296, 0, 8, lay.h);
  for (let y = 0; y < lay.h; y += 40) for (let k = 0; k < 2; k++) { c.fillStyle = ((y / 40 + k) % 2) ? '#111' : '#fff'; c.fillRect(lay.finish + k * 20, y, 20, 40); }
  // painted arrows and distance marks
  c.fillStyle = 'rgba(255,255,255,.14)';
  for (let x = 450; x < lay.finish - 100; x += 300) for (let y = 150; y < lay.h; y += 300) { c.beginPath(); c.moveTo(x, y - 40); c.lineTo(x + 50, y); c.lineTo(x, y + 40); c.lineTo(x + 18, y); c.fill(); }
  c.font = '900 64px Inter, sans-serif'; c.textAlign = 'center'; c.fillStyle = 'rgba(255,255,255,.12)';
  for (let x = 800; x < lay.finish; x += 500) { c.save(); c.translate(x, lay.h / 2); c.rotate(-Math.PI / 2); c.fillText(Math.round((lay.finish - x) / 10) + 'm', 0, 22); c.restore(); }
  c.save(); c.translate(lay.finish - 60, lay.h / 2); c.rotate(-Math.PI / 2); c.fillStyle = 'rgba(255,255,255,.5)'; c.fillText('FINISH', 0, 22); c.restore();
  c.save(); c.translate(150, lay.h / 2); c.rotate(-Math.PI / 2); c.fillStyle = 'rgba(80,50,20,.25)'; c.fillText('START', 0, 22); c.restore();
  c.fillStyle = '#7a5230';
  for (let x = 0; x <= lay.w; x += 120) { c.fillRect(x - 5, -14, 10, 14); c.fillRect(x - 5, lay.h, 10, 14); }
  c.fillRect(0, -10, lay.w, 4); c.fillRect(0, lay.h + 6, lay.w, 4);
  stands(c, -100, lay.w + 100, -40, -1, st);
  stands(c, -100, lay.w + 100, lay.h + 40, 1, st);
  // the stone owl
  const w = lay.watcher, red = L.s === 'r', warn = L.s === 'w';
  if (red) {
    const g = c.createLinearGradient(w.x, 0, 0, 0);
    g.addColorStop(0, 'rgba(255,40,40,.22)'); g.addColorStop(1, 'rgba(255,40,40,0)');
    c.fillStyle = g; c.beginPath(); c.moveTo(w.x - 40, w.y - 30); c.lineTo(0, -200); c.lineTo(0, lay.h + 200); c.lineTo(w.x - 40, w.y + 30); c.fill();
  }
  c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(w.x, w.y + 70, 110, 40, 0, 0, TAU); c.fill();
  c.fillStyle = '#6f6a62'; c.beginPath(); c.ellipse(w.x, w.y + 50, 110, 46, 0, 0, TAU); c.fill();
  const bg = c.createRadialGradient(w.x - 30, w.y - 60, 10, w.x, w.y, 120);
  bg.addColorStop(0, '#b9b3a6'); bg.addColorStop(1, '#6d675e');
  c.fillStyle = bg; c.beginPath(); c.ellipse(w.x, w.y - 10, 80, 100, 0, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 3;
  for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(w.x, w.y + 20 + i * 16, 50 - i * 6, 0.2, Math.PI - 0.2); c.stroke(); }
  for (const s of [-1, 1]) { c.fillStyle = '#7d776d'; c.beginPath(); c.moveTo(w.x + s * 30, w.y - 95); c.lineTo(w.x + s * 70, w.y - 140); c.lineTo(w.x + s * 62, w.y - 85); c.fill(); }
  if (red || warn) {
    const glow = red ? '#ff3030' : '#ffd23f', turn = warn ? 0.5 : 1;
    for (const s of red ? [-1, 1] : [-1]) {
      const ex = w.x - 34 * turn + s * 30 * turn, ey = w.y - 55;
      c.fillStyle = '#2b2620'; c.beginPath(); c.arc(ex, ey, 27, 0, TAU); c.fill();
      c.shadowColor = glow; c.shadowBlur = 30; c.fillStyle = glow; c.beginPath(); c.arc(ex, ey, 15, 0, TAU); c.fill(); c.shadowBlur = 0;
    }
    c.fillStyle = '#d99a2b'; c.beginPath(); c.moveTo(w.x - 40 * turn - 8, w.y - 30); c.lineTo(w.x - 40 * turn + 8, w.y - 30); c.lineTo(w.x - 40 * turn, w.y - 10); c.fill();
  } else {
    c.strokeStyle = 'rgba(0,0,0,.2)'; c.lineWidth = 4;
    for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(w.x - 50 + i * 25, w.y - 90); c.lineTo(w.x - 40 + i * 20, w.y + 40); c.stroke(); }
  }
  return L;
}

function drawBombArena(c) {
  c.fillStyle = '#3b2a1c'; c.fillRect(-900, -900, lay.w + 1800, lay.h + 1800);
  for (let x = 0; x < lay.w; x += 100) for (let y = 0; y < lay.h; y += 100) { c.fillStyle = ((x + y) / 100) % 2 ? '#e9c98f' : '#dfbb7c'; c.fillRect(x, y, 100, 100); }
  stands(c, -100, lay.w + 100, -50, -1, performance.now());
  stands(c, -100, lay.w + 100, lay.h + 50, 1, performance.now());
  c.strokeStyle = '#7a4b2a'; c.lineWidth = 24; c.strokeRect(-12, -12, lay.w + 24, lay.h + 24);
  c.strokeStyle = '#a8683a'; c.lineWidth = 6; c.strokeRect(-22, -22, lay.w + 44, lay.h + 44);
  for (const p of lay.pillars) {
    c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.ellipse(p.x + 8, p.y + 12, p.r, p.r * 0.8, 0, 0, TAU); c.fill();
    c.fillStyle = '#8d7a66'; c.beginPath(); c.arc(p.x, p.y + 10, p.r, 0, TAU); c.fill();
    const g = c.createRadialGradient(p.x - p.r * 0.3, p.y - p.r * 0.3, 5, p.x, p.y, p.r);
    g.addColorStop(0, '#cdbca6'); g.addColorStop(1, '#9c8a74');
    c.fillStyle = g; c.beginPath(); c.arc(p.x, p.y, p.r, 0, TAU); c.fill();
    c.strokeStyle = 'rgba(0,0,0,.2)'; c.lineWidth = 3; c.beginPath(); c.arc(p.x, p.y, p.r * 0.6, 0, TAU); c.stroke();
  }
}

function drawCourse(c, st, r) {
  const C = lay.course, t = st - (r.t0 || st);
  const sea = c.createLinearGradient(0, -400, 0, lay.h + 400);
  sea.addColorStop(0, '#5ec8f2'); sea.addColorStop(1, '#2b8fd6');
  c.fillStyle = sea; c.fillRect(-900, -900, lay.w + 1800, lay.h + 1800);
  c.strokeStyle = 'rgba(255,255,255,.25)'; c.lineWidth = 3;
  for (let i = 0; i < 40; i++) { const x = (i * 211) % (lay.w + 600) - 300, y = (i % 2 ? -140 : lay.h + 90) + Math.sin(st / 600 + i) * 12; c.beginPath(); c.arc(x, y, 26, Math.PI * 1.1, Math.PI * 1.9); c.stroke(); }
  c.fillStyle = '#c9b8f0'; c.fillRect(0, lay.h, lay.w, 18);
  const panels = ['#f6f1ff', '#ffeef6', '#eefcf6', '#fff7e3', '#eef6ff', '#f3ffe9'];
  c.fillStyle = '#fff6dc'; c.fillRect(0, 0, 450, lay.h);
  C.sections.forEach((s, i) => { c.fillStyle = panels[i % panels.length]; c.fillRect(s.x, 0, RS.SECTION_W, lay.h); });
  c.fillStyle = '#fff6dc'; c.fillRect(C.sections[C.sections.length - 1].x + RS.SECTION_W, 0, 450, lay.h);
  c.strokeStyle = 'rgba(0,0,0,.05)'; c.lineWidth = 2;
  for (let x = 0; x < lay.w; x += 50) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, lay.h); c.stroke(); }
  c.fillStyle = '#ff6fb5'; c.fillRect(0, -10, lay.w, 10); c.fillRect(0, lay.h, lay.w, 4);
  // flags
  for (const fx of C.flags.slice(1)) {
    c.fillStyle = 'rgba(46,196,182,.25)'; c.fillRect(fx - 3, 0, 6, lay.h);
    c.fillStyle = '#555'; c.fillRect(fx - 2, -40, 4, 40);
    c.fillStyle = '#2ec4b6'; c.beginPath(); c.moveTo(fx + 2, -40); c.lineTo(fx + 30, -30); c.lineTo(fx + 2, -20); c.fill();
  }
  for (let y = 0; y < lay.h; y += 35) for (let k = 0; k < 2; k++) { c.fillStyle = ((y / 35 + k) % 2) ? '#111' : '#fff'; c.fillRect(C.finish + k * 18, y, 18, 35); }
  for (const s of C.sections) {
    for (const p of s.pits) {
      c.fillStyle = '#2b8fd6'; c.beginPath(); c.roundRect(p.x, p.y, p.w, p.h, 14); c.fill();
      const g = c.createLinearGradient(0, p.y, 0, p.y + p.h); g.addColorStop(0, 'rgba(0,0,0,.35)'); g.addColorStop(0.3, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fill();
      c.setLineDash([12, 10]); c.strokeStyle = '#ffd23f'; c.lineWidth = 4; c.stroke(); c.setLineDash([]);
    }
    for (const m of s.bumpers) {
      c.fillStyle = 'rgba(0,0,0,.2)'; c.beginPath(); c.ellipse(m.x + 5, m.y + 8, m.r, m.r * 0.85, 0, 0, TAU); c.fill();
      c.fillStyle = '#ff5a8a'; c.beginPath(); c.arc(m.x, m.y, m.r, 0, TAU); c.fill();
      c.fillStyle = '#fff'; for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(m.x + Math.cos(i * 1.7) * m.r * 0.5, m.y + Math.sin(i * 1.7) * m.r * 0.5, m.r * 0.14, 0, TAU); c.fill(); }
      c.strokeStyle = '#c2185b'; c.lineWidth = 3; c.beginPath(); c.arc(m.x, m.y, m.r, 0, TAU); c.stroke();
    }
    for (const w of s.walls) {
      const g = RS.wallGap(w, t);
      c.fillStyle = '#8e6cff';
      c.beginPath(); c.roundRect(w.x - w.th / 2, -6, w.th, g - w.gap / 2 + 6, 8); c.fill();
      c.beginPath(); c.roundRect(w.x - w.th / 2, g + w.gap / 2, w.th, lay.h - g - w.gap / 2 + 6, 8); c.fill();
      c.fillStyle = 'rgba(255,255,255,.3)'; c.fillRect(w.x - w.th / 2 + 4, 0, 6, g - w.gap / 2 - 4); c.fillRect(w.x - w.th / 2 + 4, g + w.gap / 2 + 4, 6, lay.h - g - w.gap / 2 - 4);
    }
    for (const p of s.pushers) {
      const y = RS.pusherY(p, t), h = p.size / 2;
      c.fillStyle = 'rgba(0,0,0,.2)'; c.fillRect(p.x - h + 6, y - h + 8, p.size, p.size);
      c.fillStyle = '#ff9f1c'; c.beginPath(); c.roundRect(p.x - h, y - h, p.size, p.size, 12); c.fill();
      c.strokeStyle = '#c46a00'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#5a3200'; c.beginPath(); c.arc(p.x - 14, y - 6, 5, 0, TAU); c.arc(p.x + 14, y - 6, 5, 0, TAU); c.fill();
      c.fillRect(p.x - 14, y + 12, 28, 5);
    }
    for (const sw of s.sweepers) {
      const a = RS.sweeperAngle(sw, t), ux = Math.cos(a) * sw.len, uy = Math.sin(a) * sw.len;
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 22; c.beginPath(); c.moveTo(sw.x - ux + 6, sw.y - uy + 10); c.lineTo(sw.x + ux + 6, sw.y + uy + 10); c.stroke();
      c.strokeStyle = '#e63946'; c.lineWidth = 20; c.beginPath(); c.moveTo(sw.x - ux, sw.y - uy); c.lineTo(sw.x + ux, sw.y + uy); c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 20; c.setLineDash([18, 22]); c.beginPath(); c.moveTo(sw.x - ux, sw.y - uy); c.lineTo(sw.x + ux, sw.y + uy); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#3d405b'; c.beginPath(); c.arc(sw.x, sw.y, 22, 0, TAU); c.fill();
      c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(sw.x, sw.y, 9, 0, TAU); c.fill();
      c.lineCap = 'butt';
    }
  }
}

function drawSafe(c, st, r) {
  const cy = r.cyc, dropping = cy && st >= cy.dropAt && st < cy.backAt;
  c.fillStyle = '#16123a'; c.fillRect(-900, -900, lay.w + 1800, lay.h + 1800);
  for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(255,255,255,${0.2 + (i % 5) / 10})`; c.fillRect((i * 137) % (lay.w + 800) - 400, (i * 271) % (lay.h + 800) - 400, 2, 2); }
  const SYM_COL = { '⭐': '#ffd23f', '🍎': '#ff5a5a', '🌙': '#8e6cff', '⚡': '#ff9f1c', '💎': '#2ec4b6', '🍀': '#7bd35a' };
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '74px serif';
  for (let i = 0; i < RS.GRID * RS.GRID; i++) {
    const x = (i % RS.GRID) * RS.CELL, y = Math.floor(i / RS.GRID) * RS.CELL, sym = cy ? cy.grid[i] : RS.SYMBOLS[i % 6];
    const safe = cy && sym === cy.target;
    if (dropping && !safe) {
      const k = Math.min(1, (st - cy.dropAt) / 350);
      if (k >= 1) continue;
      c.globalAlpha = 1 - k;
    }
    const col = SYM_COL[sym] || '#888';
    c.fillStyle = shade(col, -0.55); c.beginPath(); c.roundRect(x + 6, y + 14, RS.CELL - 12, RS.CELL - 12, 18); c.fill();
    c.fillStyle = shade(col, -0.15); c.beginPath(); c.roundRect(x + 6, y + 6, RS.CELL - 12, RS.CELL - 12, 18); c.fill();
    if (dropping && safe) { c.shadowColor = '#fff'; c.shadowBlur = 25; c.strokeStyle = '#fff'; c.lineWidth = 5; c.stroke(); c.shadowBlur = 0; }
    c.fillStyle = 'rgba(255,255,255,.18)'; c.beginPath(); c.roundRect(x + 16, y + 14, RS.CELL - 32, 26, 12); c.fill();
    c.fillText(sym, x + RS.CELL / 2, y + RS.CELL / 2 + 4);
    c.globalAlpha = 1;
  }
  c.textBaseline = 'alphabetic';
}

function drawArena(c, st, r) {
  const t = st - (r.t0 || st), rad = RS.arenaRadius(t);
  c.fillStyle = '#3a0c05'; c.fillRect(-1200, -1200, lay.w + 2400, lay.h + 2400);
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4 + st / 4000, d = 700 + (i % 5) * 90;
    c.fillStyle = `rgba(255,${90 + (i % 4) * 30},20,${0.25 + 0.15 * Math.sin(st / 500 + i)})`;
    c.beginPath(); c.ellipse(RS.ACX + Math.cos(a) * d, RS.ACY + Math.sin(a) * d, 120, 60, a, 0, TAU); c.fill();
  }
  if (rad <= 0) return;
  c.fillStyle = 'rgba(255,120,30,.35)'; c.beginPath(); c.arc(RS.ACX, RS.ACY, rad + 26, 0, TAU); c.fill();
  c.fillStyle = '#5b4a3e'; c.beginPath(); c.arc(RS.ACX, RS.ACY + 16, rad, 0, TAU); c.fill();
  const g = c.createRadialGradient(RS.ACX - rad * 0.3, RS.ACY - rad * 0.3, 10, RS.ACX, RS.ACY, rad);
  g.addColorStop(0, '#b8a58c'); g.addColorStop(1, '#8a7660');
  c.fillStyle = g; c.beginPath(); c.arc(RS.ACX, RS.ACY, rad, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(0,0,0,.15)'; c.lineWidth = 3;
  for (let k = 120; k < rad; k += 120) { c.beginPath(); c.arc(RS.ACX, RS.ACY, k, 0, TAU); c.stroke(); }
  c.strokeStyle = '#e9b44c'; c.lineWidth = 4; c.beginPath(); c.arc(RS.ACX, RS.ACY, 70, 0, TAU); c.stroke();
  const shrinking = (t > 12000 && t < 80000) || t > 100000;
  c.strokeStyle = shrinking ? `rgba(255,80,40,${0.55 + 0.35 * Math.sin(st / 150)})` : 'rgba(255,255,255,.35)';
  c.lineWidth = 8; c.beginPath(); c.arc(RS.ACX, RS.ACY, rad - 4, 0, TAU); c.stroke();
}

function drawGlass(c, st, r) {
  const G = RS.GLASS, gl = r.glass || { broken: [], proven: [] };
  const gr = c.createLinearGradient(0, -500, 0, G.h + 500);
  gr.addColorStop(0, '#0b1026'); gr.addColorStop(0.5, '#151a3d'); gr.addColorStop(1, '#0b1026');
  c.fillStyle = gr; c.fillRect(-1000, -800, G.w + 2000, G.h + 1600);
  // mist far below
  for (let i = 0; i < 18; i++) {
    const x = (i * 173 + st / 40) % (G.w + 600) - 300, y = (i * 97) % G.h;
    c.fillStyle = 'rgba(120,140,255,.06)'; c.beginPath(); c.ellipse(x, y, 220, 60, 0, 0, TAU); c.fill();
  }
  // support beams under every lane
  c.strokeStyle = '#3a4170'; c.lineWidth = 10;
  for (const ly of G.lanes) { c.beginPath(); c.moveTo(G.startEnd, ly - G.ph / 2 - 8); c.lineTo(G.finishX, ly - G.ph / 2 - 8); c.stroke(); c.beginPath(); c.moveTo(G.startEnd, ly + G.ph / 2 + 8); c.lineTo(G.finishX, ly + G.ph / 2 + 8); c.stroke(); }
  // start and finish decks
  const deck = (x0, x1, col) => {
    c.fillStyle = shade(col, -0.45); c.fillRect(x0, 90 + 18, x1 - x0, 520);
    c.fillStyle = col; c.fillRect(x0, 90, x1 - x0, 520);
    c.strokeStyle = 'rgba(0,0,0,.12)'; c.lineWidth = 2; for (let x = x0; x < x1; x += 40) { c.beginPath(); c.moveTo(x, 90); c.lineTo(x, 610); c.stroke(); }
  };
  deck(-200, G.startEnd, '#b98a5a'); deck(G.finishX, G.w + 200, '#b98a5a');
  for (let y = 90; y < 610; y += 35) for (let k = 0; k < 2; k++) { c.fillStyle = ((y / 35 + k) % 2) ? '#111' : '#fff'; c.fillRect(G.finish + k * 18, y, 18, 35); }
  // panels
  for (let row = 0; row < G.rows; row++) for (let lane = 0; lane < 2; lane++) {
    const key = row * 2 + lane, x = G.x0 + row * G.step, y = G.lanes[lane] - G.ph / 2;
    if (gl.broken.includes(key)) {
      c.strokeStyle = 'rgba(180,220,255,.35)'; c.lineWidth = 3; c.setLineDash([8, 8]); c.strokeRect(x, y, G.pw, G.ph); c.setLineDash([]);
      continue;
    }
    const proven = gl.proven.includes(key);
    c.fillStyle = proven ? 'rgba(90,255,170,.35)' : 'rgba(150,210,255,.28)';
    c.beginPath(); c.roundRect(x, y, G.pw, G.ph, 6); c.fill();
    c.strokeStyle = proven ? '#5affaa' : 'rgba(210,240,255,.85)'; c.lineWidth = proven ? 5 : 3; c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(x + 14, y + 20); c.lineTo(x + 50, y + 8 + 4); c.moveTo(x + 14, y + 40); c.lineTo(x + 80, y + 14); c.stroke();
    if (row === 0) { c.fillStyle = 'rgba(255,255,255,.5)'; c.font = '700 18px Inter, sans-serif'; c.textAlign = 'center'; c.fillText(lane ? '▼' : '▲', x + G.pw / 2, y + G.ph / 2 + 6); }
  }
}

function drawJump(c, st, r, pass) {
  const J = RS.JUMP, t = st - (r.t0 || st);
  if (pass === 0) {
    c.fillStyle = '#1a0f2e'; c.fillRect(-1200, -1200, 3400, 3400);
    for (let i = 0; i < 70; i++) { c.fillStyle = `rgba(255,255,255,${0.15 + (i % 6) / 12})`; c.fillRect((i * 173) % 2200 - 600, (i * 311) % 2200 - 600, 2, 2); }
    c.fillStyle = '#2b1d4a'; c.beginPath(); c.arc(J.cx, J.cy + 22, J.r, 0, TAU); c.fill();
    const g = c.createRadialGradient(J.cx - 120, J.cy - 120, 20, J.cx, J.cy, J.r);
    g.addColorStop(0, '#7de2d1'); g.addColorStop(1, '#2ec4b6');
    c.fillStyle = g; c.beginPath(); c.arc(J.cx, J.cy, J.r, 0, TAU); c.fill();
    c.strokeStyle = 'rgba(255,255,255,.25)'; c.lineWidth = 3;
    for (let k = 90; k < J.r; k += 90) { c.beginPath(); c.arc(J.cx, J.cy, k, 0, TAU); c.stroke(); }
    c.strokeStyle = '#ffd23f'; c.lineWidth = 8; c.beginPath(); c.arc(J.cx, J.cy, J.r - 4, 0, TAU); c.stroke();
    // shadows of the bars on the floor
    for (const [a] of RS.jumpBars(t)) {
      c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 26; c.lineCap = 'round';
      c.beginPath(); c.moveTo(J.cx + 8, J.cy + 14); c.lineTo(J.cx + Math.cos(a) * J.len + 8, J.cy + Math.sin(a) * J.len + 14); c.stroke(); c.lineCap = 'butt';
    }
    return;
  }
  for (const [a, live] of RS.jumpBars(t)) {
    const ex = J.cx + Math.cos(a) * J.len, ey = J.cy + Math.sin(a) * J.len;
    c.globalAlpha = live ? 1 : 0.35 + 0.25 * Math.sin(st / 90);
    c.lineCap = 'round';
    c.strokeStyle = '#e63946'; c.lineWidth = 20; c.beginPath(); c.moveTo(J.cx, J.cy - 6); c.lineTo(ex, ey - 6); c.stroke();
    c.strokeStyle = '#fff'; c.setLineDash([18, 22]); c.beginPath(); c.moveTo(J.cx, J.cy - 6); c.lineTo(ex, ey - 6); c.stroke(); c.setLineDash([]);
    c.lineCap = 'butt'; c.globalAlpha = 1;
  }
  c.fillStyle = '#3d405b'; c.beginPath(); c.arc(J.cx, J.cy - 6, J.hub, 0, TAU); c.fill();
  c.fillStyle = '#ffd23f'; c.beginPath(); c.arc(J.cx, J.cy - 6, J.hub * 0.4, 0, TAU); c.fill();
}

function drawYard(c, st, r) {
  const F = RS.FIELD, m = r.mode;
  const pal = m === 'meteor' ? ['#3a2a24', '#5a4035', '#4b352c'] : m === 'coins' ? ['#2f5d3a', '#7cc46a', '#6db55c'] : ['#1f4d2c', '#86cf63', '#78c257'];
  c.fillStyle = pal[0]; c.fillRect(-1000, -1000, F.w + 2000, F.h + 2000);
  if (m === 'meteor') {
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(255,${80 + (i % 5) * 25},30,${0.18 + 0.12 * Math.sin(st / 600 + i)})`; c.beginPath(); c.arc((i * 263) % (F.w + 900) - 450, (i * 397) % (F.h + 900) - 450, 30 + (i % 4) * 14, 0, TAU); c.fill(); }
  }
  // the ground, with a soft checker
  c.fillStyle = shade(pal[1], -0.35); c.beginPath(); c.roundRect(-14, -6, F.w + 28, F.h + 26, 40); c.fill();
  c.fillStyle = pal[1]; c.beginPath(); c.roundRect(-14, -14, F.w + 28, F.h + 28, 40); c.fill();
  c.save(); c.clip();
  for (let x = 0; x < F.w; x += 100) for (let y = 0; y < F.h; y += 100) if (((x + y) / 100) % 2) { c.fillStyle = pal[2]; c.fillRect(x, y, 100, 100); }
  if (m === 'meteor') for (const k of craters) {
    const a = Math.max(0, 1 - (st - k.at) / 14000);
    if (a <= 0) continue;
    c.globalAlpha = a * 0.8; c.fillStyle = '#2a1a14'; c.beginPath(); c.ellipse(k.x, k.y, k.r * 0.8, k.r * 0.65, 0, 0, TAU); c.fill();
    c.globalAlpha = a * 0.5; c.strokeStyle = '#ff7a2a'; c.lineWidth = 3; c.stroke(); c.globalAlpha = 1;
  }
  c.restore();
  c.strokeStyle = m === 'meteor' ? '#ff7a2a' : '#f4f1de'; c.lineWidth = 6; c.beginPath(); c.roundRect(-14, -14, F.w + 28, F.h + 28, 40); c.stroke();
  if (m === 'hill') drawHill(c, st, r);
  if (m === 'coins') drawCoins(c, st);
  if (m === 'meteor') drawMeteorShadows(c, st, r);
}
function drawHill(c, st, r) {
  const t = st - (r.t0 || st), z = RS.hillAt(r.seed, t);
  if (z.moving) { c.setLineDash([14, 12]); c.strokeStyle = 'rgba(255,226,122,.55)'; c.lineWidth = 4; c.beginPath(); c.arc(z.next.x, z.next.y, z.r, 0, TAU); c.stroke(); c.setLineDash([]); }
  const pulse = 0.5 + 0.5 * Math.sin(st / 260);
  const g = c.createRadialGradient(z.x, z.y, 10, z.x, z.y, z.r);
  g.addColorStop(0, 'rgba(255,226,122,.65)'); g.addColorStop(1, `rgba(233,180,76,${0.25 + pulse * 0.15})`);
  c.fillStyle = g; c.beginPath(); c.arc(z.x, z.y, z.r, 0, TAU); c.fill();
  c.strokeStyle = '#ffe27a'; c.lineWidth = 6; c.beginPath(); c.arc(z.x, z.y, z.r, 0, TAU); c.stroke();
  c.strokeStyle = `rgba(255,255,255,${0.5 * (1 - pulse)})`; c.lineWidth = 3; c.beginPath(); c.arc(z.x, z.y, z.r + 10 + pulse * 18, 0, TAU); c.stroke();
  c.font = '40px serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.globalAlpha = 0.85; c.fillText('👑', z.x, z.y); c.globalAlpha = 1; c.textBaseline = 'alphabetic';
  // a pointer from your bean when the zone is off screen-ish
  if (S.me && S.me.inRound && !(me.flag & 6)) {
    const dx = z.x - me.x, dy = z.y - me.y, d = Math.hypot(dx, dy);
    if (d > z.r + 120) { const ux = dx / d, uy = dy / d, px = me.x + ux * 70, py = me.y + uy * 70; c.fillStyle = 'rgba(255,226,122,.9)'; c.beginPath(); c.moveTo(px + ux * 18, py + uy * 18); c.lineTo(px - uy * 10, py + ux * 10); c.lineTo(px + uy * 10, py - ux * 10); c.fill(); }
  }
}
function drawCoins(c, st) {
  for (const [id, x, y] of coins) {
    const sx = Math.abs(Math.cos(st / 300 + id)), bob = Math.sin(st / 250 + id) * 3;
    c.fillStyle = 'rgba(0,0,0,.2)'; c.beginPath(); c.ellipse(x, y + 12, 12, 5, 0, 0, TAU); c.fill();
    c.fillStyle = '#c98a12'; c.beginPath(); c.ellipse(x, y - 6 + bob, 14 * Math.max(0.2, sx), 14, 0, 0, TAU); c.fill();
    c.fillStyle = '#ffd23f'; c.beginPath(); c.ellipse(x, y - 8 + bob, 12 * Math.max(0.15, sx), 12, 0, 0, TAU); c.fill();
    if (sx > 0.5) { c.fillStyle = '#c98a12'; c.font = '900 12px Inter, sans-serif'; c.textAlign = 'center'; c.fillText('H', x, y - 4 + bob); }
  }
}
// ----- Pixel Detective -----
const picCache = new Map();
function picSource(pic) {
  if (picCache.has(pic)) return picCache.get(pic);
  const cv = document.createElement('canvas'); cv.width = cv.height = 192;
  const x = cv.getContext('2d');
  x.fillStyle = '#f4f1de'; x.fillRect(0, 0, 192, 192);
  x.font = '150px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(pic, 96, 104);
  picCache.set(pic, cv);
  return cv;
}
const pixTmp = document.createElement('canvas');
function drawPixel(c, st, r) {
  const P = RS.PIXEL, X = r.pix, sc = P.screen;
  c.fillStyle = '#16132b'; c.fillRect(-1000, -1000, P.w + 2000, P.h + 2000);
  // the floor
  c.fillStyle = '#2a2550'; c.beginPath(); c.roundRect(-14, -14, P.w + 28, P.h + 28, 40); c.fill();
  c.save(); c.clip();
  for (let x = 0; x < P.w; x += 70) for (let y = 0; y < P.h; y += 70) if (((x + y) / 70) % 2) { c.fillStyle = '#2f2a5a'; c.fillRect(x, y, 70, 70); }
  c.restore();
  c.strokeStyle = '#7ad7ff'; c.lineWidth = 5; c.beginPath(); c.roundRect(-14, -14, P.w + 28, P.h + 28, 40); c.stroke();
  // the big screen
  c.fillStyle = '#0b0a18'; c.beginPath(); c.roundRect(sc.x - 26, sc.y - 18, sc.s + 52, sc.s + 54, 20); c.fill();
  c.strokeStyle = '#7ad7ff'; c.lineWidth = 4; c.stroke();
  if (X && st >= X.askAt) {
    const cells = X.ans != null ? 0 : RS.pixelCells(st - X.askAt), src = picSource(X.pic);
    c.save(); c.imageSmoothingEnabled = false;
    if (cells) { pixTmp.width = pixTmp.height = cells; const t = pixTmp.getContext('2d'); t.imageSmoothingEnabled = true; t.drawImage(src, 0, 0, cells, cells); c.drawImage(pixTmp, sc.x, sc.y, sc.s, sc.s); }
    else c.drawImage(src, sc.x, sc.y, sc.s, sc.s);
    c.restore();
    if (X.ans == null) { // a timer bar under the picture
      const f = Math.max(0, 1 - (st - X.askAt) / (X.revealAt - X.askAt));
      c.fillStyle = '#ffffff22'; c.fillRect(sc.x, sc.y + sc.s + 10, sc.s, 14);
      c.fillStyle = f < 0.3 ? '#ff5a5a' : '#7ad7ff'; c.fillRect(sc.x, sc.y + sc.s + 10, sc.s * f, 14);
    }
  } else {
    c.fillStyle = '#7ad7ff'; c.font = '900 64px Inter, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('?', sc.x + sc.s / 2, sc.y + sc.s / 2); c.textBaseline = 'alphabetic';
  }
  c.fillStyle = '#d6d1f5'; c.font = '800 22px Inter, sans-serif'; c.textAlign = 'center';
  if (X) c.fillText(`Picture ${X.i + 1} of ${X.n}`, sc.x + sc.s / 2, sc.y + sc.s + 50 - 6 + 18);
  // the answer pads
  const cols = ['#ff5a5a', '#3a86ff', '#ffd23f', '#7bd35a'];
  P.pads.forEach((p, i) => {
    const reveal = X && X.ans != null, right = reveal && X.ans === i, mine = X && X.mine === i;
    c.globalAlpha = reveal && !right ? 0.35 : 1;
    c.fillStyle = shade(cols[i], -0.45); c.beginPath(); c.roundRect(p.x, p.y + 8, p.w, p.h, 26); c.fill();
    c.fillStyle = cols[i]; c.beginPath(); c.roundRect(p.x, p.y, p.w, p.h, 26); c.fill();
    if (mine || right) { c.strokeStyle = right ? '#fff' : '#0b0a18'; c.lineWidth = right ? 10 : 7; c.stroke(); }
    c.fillStyle = 'rgba(0,0,0,.18)'; c.beginPath(); c.roundRect(p.x + 18, p.y + 18, p.w - 36, p.h - 36, 18); c.fill();
    c.fillStyle = i === 2 ? '#2a1c00' : '#fff'; c.textAlign = 'center';
    c.font = '900 30px Inter, sans-serif'; c.fillText('ABCD'[i], p.x + p.w / 2, p.y + 70);
    if (X && st >= X.askAt) {
      const txt = X.opts[i]; let fs = 34; c.font = `800 ${fs}px Inter, sans-serif`;
      while (c.measureText(txt).width > p.w - 40 && fs > 18) { fs -= 2; c.font = `800 ${fs}px Inter, sans-serif`; }
      c.fillText(txt, p.x + p.w / 2, p.y + p.h / 2 + 12);
    }
    if (mine) { c.font = '800 18px Inter, sans-serif'; c.fillText('🔒 your answer', p.x + p.w / 2, p.y + p.h - 34); }
    if (reveal && X.counts) { c.font = '800 18px Inter, sans-serif'; c.fillText(`${X.counts[i]} picked this`, p.x + p.w / 2, p.y + p.h - (mine ? 60 : 34)); }
    c.globalAlpha = 1;
  });
}

// ----- Virus Outbreak -----
function drawVirus(c, st) {
  const V = RS.VIRUS;
  c.fillStyle = '#0d1b1e'; c.fillRect(-1000, -1000, V.w + 2000, V.h + 2000);
  c.fillStyle = '#9fb3b0'; c.beginPath(); c.roundRect(-14, -6, V.w + 28, V.h + 26, 30); c.fill();
  c.fillStyle = '#d9e4e1'; c.beginPath(); c.roundRect(-14, -14, V.w + 28, V.h + 28, 30); c.fill();
  c.save(); c.clip();
  for (let x = 0; x < V.w; x += 70) for (let y = 0; y < V.h; y += 70) if (((x + y) / 70) % 2) { c.fillStyle = '#cfdcd8'; c.fillRect(x, y, 70, 70); }
  // hazard stripes along the edges
  c.fillStyle = '#ffd23f'; c.fillRect(-14, -14, V.w + 28, 18); c.fillRect(-14, V.h - 4, V.w + 28, 18);
  c.fillStyle = '#1d1d24'; for (let x = -14; x < V.w + 14; x += 40) { c.beginPath(); c.moveTo(x, -14); c.lineTo(x + 20, -14); c.lineTo(x + 2, 4); c.lineTo(x - 18, 4); c.fill(); c.beginPath(); c.moveTo(x, V.h - 4); c.lineTo(x + 20, V.h - 4); c.lineTo(x + 2, V.h + 14); c.lineTo(x - 18, V.h + 14); c.fill(); }
  // a big biohazard-ish floor mark
  c.globalAlpha = 0.12; c.fillStyle = '#2e8b57'; c.font = '420px serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('☣', V.w / 2, V.h / 2); c.globalAlpha = 1; c.textBaseline = 'alphabetic';
  c.restore();
  c.strokeStyle = '#2e8b57'; c.lineWidth = 6; c.beginPath(); c.roundRect(-14, -14, V.w + 28, V.h + 28, 30); c.stroke();
  // cure vials
  for (const [id, x, y] of coins) {
    const bob = Math.sin(st / 250 + id) * 4, glow = 0.5 + 0.5 * Math.sin(st / 200 + id);
    c.fillStyle = 'rgba(0,0,0,.2)'; c.beginPath(); c.ellipse(x, y + 14, 12, 5, 0, 0, TAU); c.fill();
    c.fillStyle = `rgba(125,255,176,${0.25 + glow * 0.25})`; c.beginPath(); c.arc(x, y - 6 + bob, 24, 0, TAU); c.fill();
    c.font = '30px serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('💉', x, y - 6 + bob); c.textBaseline = 'alphabetic';
  }
}
function virusAura(c, b, st) {
  if (b.inf) {
    const p = 0.5 + 0.5 * Math.sin(st / 160 + b.x);
    c.fillStyle = `rgba(120,255,40,${0.22 + p * 0.18})`; c.beginPath(); c.ellipse(b.x, b.y + 2, 34 + p * 6, 18 + p * 3, 0, 0, TAU); c.fill();
    for (let k = 0; k < 3; k++) { const a = st / 400 + k * 2.1; c.fillStyle = 'rgba(140,255,58,.7)'; c.beginPath(); c.arc(b.x + Math.cos(a) * 26, b.y - 30 - b.z + Math.sin(a) * 14, 4, 0, TAU); c.fill(); }
  } else if (b.cure) {
    c.strokeStyle = 'rgba(125,255,176,.85)'; c.lineWidth = 3; c.beginPath(); c.ellipse(b.x, b.y + 2, 30, 15, 0, 0, TAU); c.stroke();
  }
}
function drawMeteorShadows(c, st, r) {
  const t = st - (r.t0 || st), W0 = RS.METEOR.warn;
  for (const [mt, x, y, rad] of lay.meteors) {
    if (mt - W0 > t) break;
    if (mt < t) continue;
    const k = 1 - (mt - t) / W0;
    c.fillStyle = `rgba(200,20,20,${0.15 + k * 0.35})`; c.beginPath(); c.ellipse(x, y, rad, rad * 0.8, 0, 0, TAU); c.fill();
    c.strokeStyle = `rgba(255,60,40,${0.5 + 0.4 * Math.sin(st / 70)})`; c.lineWidth = 3; c.beginPath(); c.ellipse(x, y, rad, rad * 0.8, 0, 0, TAU); c.stroke();
    c.fillStyle = 'rgba(80,0,0,.35)'; c.beginPath(); c.ellipse(x, y, rad * k, rad * 0.8 * k, 0, 0, TAU); c.fill();
  }
}
function drawMeteorRocks(c, st, r) {
  const t = st - (r.t0 || st), W0 = RS.METEOR.warn;
  for (const [mt, x, y, rad] of lay.meteors) {
    if (mt - W0 > t) break;
    if (mt < t) continue;
    const left = (mt - t) / W0, h = left * 900, ox = left * 260;
    const rx = x + ox, ry = y - h, size = rad * 0.45;
    const tail = c.createLinearGradient(rx, ry, rx + 140, ry - 260);
    tail.addColorStop(0, 'rgba(255,170,60,.8)'); tail.addColorStop(1, 'rgba(255,90,30,0)');
    c.strokeStyle = tail; c.lineWidth = size * 1.3; c.lineCap = 'round'; c.beginPath(); c.moveTo(rx, ry); c.lineTo(rx + 140, ry - 260); c.stroke(); c.lineCap = 'butt';
    c.fillStyle = '#5b3a2a'; c.beginPath(); c.arc(rx, ry, size, 0, TAU); c.fill();
    c.fillStyle = '#ff9f1c'; c.beginPath(); c.arc(rx - size * 0.3, ry + size * 0.3, size * 0.45, 0, TAU); c.fill();
  }
}

// Don't Stop Running
function drawRun(c, st, r) {
  const Rn = RS.RUN, x0 = cam.x - W / cam.s, x1 = cam.x + W / cam.s;
  c.fillStyle = '#1b2a4a'; c.fillRect(x0 - 100, -900, x1 - x0 + 200, Rn.h + 1800);
  for (let i = Math.floor(x0 / 300); i < x1 / 300; i++) { c.fillStyle = 'rgba(255,255,255,.06)'; c.fillRect(i * 300 + 40, -220 - (i % 3) * 60, 120, 160 + (i % 3) * 60); c.fillRect(i * 300 + 70, Rn.h + 90, 90, 140); }
  c.fillStyle = '#c94f4f'; c.fillRect(x0, 0, x1 - x0, Rn.h);
  c.fillStyle = 'rgba(255,255,255,.65)';
  for (let lane = 1; lane < 5; lane++) for (let x = Math.floor(x0 / 80) * 80; x < x1; x += 80) c.fillRect(x, lane * Rn.h / 5 - 2, 40, 4);
  c.fillStyle = '#f4f1de'; c.fillRect(x0, -12, x1 - x0, 12); c.fillRect(x0, Rn.h, x1 - x0, 12);
  for (let m = Math.ceil(x0 / 1000) * 1000; m < x1; m += 1000) { c.fillStyle = 'rgba(255,255,255,.3)'; c.font = '900 40px Inter, sans-serif'; c.textAlign = 'center'; c.fillText(`${m / 10}m`, m, Rn.h / 2 + 14); }
  for (const o of lay.track) {
    if (o.x + o.w < x0) continue;
    if (o.x > x1) break;
    if (o.k === 'pit') {
      c.fillStyle = '#0b0f1e'; c.beginPath(); c.roundRect(o.x, o.y, o.w, o.h, 10); c.fill();
      c.setLineDash([10, 8]); c.strokeStyle = '#ffd23f'; c.lineWidth = 4; c.stroke(); c.setLineDash([]);
    } else if (o.k === 'hurdle') {
      c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(o.x + 6, 6, o.w, Rn.h);
      for (let y = 0; y < Rn.h; y += 40) { c.fillStyle = (y / 40) % 2 ? '#fff' : '#3a86ff'; c.fillRect(o.x, y, o.w, 40); }
    } else {
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(o.x + 8, o.y + 12, o.w, o.h);
      c.fillStyle = '#b5793f'; c.fillRect(o.x, o.y, o.w, o.h);
      c.strokeStyle = '#7a4b22'; c.lineWidth = 5; c.strokeRect(o.x + 3, o.y + 3, o.w - 6, o.h - 6);
      c.beginPath(); c.moveTo(o.x + 4, o.y + 4); c.lineTo(o.x + o.w - 4, o.y + o.h - 4); c.moveTo(o.x + o.w - 4, o.y + 4); c.lineTo(o.x + 4, o.y + o.h - 4); c.stroke();
    }
  }
}
function drawRunWall(c, st, r) {
  const wx = RS.runWall(st - (r.t0 || st)), h = RS.RUN.h;
  const g = c.createLinearGradient(wx - 400, 0, wx, 0); g.addColorStop(0, 'rgba(60,0,80,.95)'); g.addColorStop(1, 'rgba(140,40,200,.9)');
  c.fillStyle = g; c.fillRect(wx - 3000, -900, 3000, h + 1800);
  c.fillStyle = '#e0aaff';
  for (let y = -40; y < h + 40; y += 40) { const k = Math.sin(st / 90 + y) * 8; c.beginPath(); c.moveTo(wx, y); c.lineTo(wx + 34 + k, y + 20); c.lineTo(wx, y + 40); c.fill(); }
  c.font = '64px serif'; c.textAlign = 'center'; c.fillText('🧱', wx - 60, h / 2 + 20);
}

// Human Bowling
function drawBowl(c, st, r) {
  const B = RS.BOWL, t = st - (r.t0 || st);
  c.fillStyle = '#1c1430'; c.fillRect(-1000, -1000, B.w + 2000, B.h + 2000);
  c.fillStyle = '#3d2c5c'; c.fillRect(-70, -70, B.w + 140, B.h + 140);
  for (let x = 0; x < B.w; x += 50) { c.fillStyle = (x / 50) % 2 ? '#e8c48a' : '#ddb67a'; c.fillRect(x, 0, 50, B.h); }
  c.fillStyle = 'rgba(255,255,255,.18)'; for (let i = 0; i < 7; i++) { c.beginPath(); c.moveTo(B.w / 2 - 150 + i * 50, B.h - 120); c.lineTo(B.w / 2 - 135 + i * 50, B.h - 170); c.lineTo(B.w / 2 - 120 + i * 50, B.h - 120); c.fill(); }
  c.strokeStyle = '#b08850'; c.lineWidth = 8; c.strokeRect(0, 0, B.w, B.h);
  // pins in the corners
  c.font = '34px serif'; c.textAlign = 'center';
  for (const [x, y] of [[40, 50], [B.w - 40, 50], [40, B.h - 20], [B.w - 40, B.h - 20]]) c.fillText('🎳', x, y);
  // arrows for balls about to come in
  for (const b of lay.balls) {
    if (b.t - B.warn > t) break;
    if (b.t < t) continue;
    const k = 1 - (b.t - t) / B.warn, a = 0.4 + 0.6 * Math.abs(Math.sin(st / 90));
    const [x, y, ang] = b.side === 0 ? [30, b.off, 0] : b.side === 1 ? [B.w - 30, b.off, Math.PI] : b.side === 2 ? [b.off, 30, Math.PI / 2] : [b.off, B.h - 30, -Math.PI / 2];
    c.save(); c.translate(x, y); c.rotate(ang); c.globalAlpha = a;
    c.fillStyle = 'rgba(255,60,60,.25)'; c.fillRect(0, -b.r, 260 * k, b.r * 2);
    c.fillStyle = '#ff3b3b'; c.beginPath(); c.moveTo(34, 0); c.lineTo(0, -22); c.lineTo(0, 22); c.fill();
    c.restore(); c.globalAlpha = 1;
  }
}
function drawBowlBalls(c, st, r) {
  const t = st - (r.t0 || st);
  const cols = ['#e63946', '#3a86ff', '#2ec4b6', '#8e6cff', '#ff9f1c', '#3d405b'];
  for (const [i, b] of lay.balls.entries()) {
    if (b.t > t) break;
    const at = RS.bowlAt(b, t);
    if (!at) continue;
    const roll = (t - b.t) / 1000 * b.v / b.r;
    c.fillStyle = 'rgba(0,0,0,.25)'; c.beginPath(); c.ellipse(at.x + 8, at.y + b.r * 0.5, b.r, b.r * 0.45, 0, 0, TAU); c.fill();
    const col = cols[i % cols.length], g = c.createRadialGradient(at.x - b.r * 0.35, at.y - b.r * 0.45, b.r * 0.1, at.x, at.y - b.r * 0.2, b.r);
    g.addColorStop(0, shade(col, 0.4)); g.addColorStop(1, shade(col, -0.35));
    c.fillStyle = g; c.beginPath(); c.arc(at.x, at.y - b.r * 0.2, b.r, 0, TAU); c.fill();
    c.fillStyle = 'rgba(0,0,0,.55)';
    for (let k = 0; k < 3; k++) { const a = roll + k * 0.5; c.beginPath(); c.arc(at.x + Math.cos(a) * b.r * 0.45, at.y - b.r * 0.2 + Math.sin(a) * b.r * 0.3, b.r * 0.1, 0, TAU); c.fill(); }
  }
}

// Avalanche
function drawAva(c, st, r) {
  const A = RS.AVA, t = st - (r.t0 || st);
  c.fillStyle = '#20324a'; c.fillRect(-1000, -1000, A.w + 2000, A.h + 2000);
  const g = c.createLinearGradient(0, 0, 0, A.h); g.addColorStop(0, '#dfe9f3'); g.addColorStop(1, '#b8cbe0');
  c.fillStyle = g; c.fillRect(0, -200, A.w, A.h + 200);
  // the slope slides: streaks moving down
  c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 3;
  for (let i = 0; i < 30; i++) { const x = (i * 97) % A.w, y = ((i * 211 + st / 1000 * A.slide * 3) % (A.h + 200)) - 200; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 40); c.stroke(); }
  // pines along the sides
  c.font = '54px serif'; c.textAlign = 'center';
  for (let y = -150; y < A.h; y += 150) { c.fillText('🌲', -50, y + 40); c.fillText('🌲', A.w + 50, y + 100); }
  // the deep snow at the bottom
  const sg = c.createLinearGradient(0, A.snow - 60, 0, A.h); sg.addColorStop(0, 'rgba(120,170,230,0)'); sg.addColorStop(0.4, 'rgba(120,170,230,.7)'); sg.addColorStop(1, '#5b8fd1');
  c.fillStyle = sg; c.fillRect(0, A.snow - 60, A.w, A.h - A.snow + 200);
  c.setLineDash([16, 12]); c.strokeStyle = '#e63946'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, A.snow); c.lineTo(A.w, A.snow); c.stroke(); c.setLineDash([]);
  c.fillStyle = 'rgba(255,255,255,.85)'; c.font = '900 26px Inter, sans-serif'; c.fillText('❄️ DEEP SNOW ❄️', A.w / 2, A.snow + 60);
  // warnings at the top for what is coming
  for (const o of lay.rocks) {
    if (o.t - A.warn > t) break;
    if (o.t < t) continue;
    const a = 0.4 + 0.5 * Math.abs(Math.sin(st / 100));
    c.fillStyle = `rgba(230,57,70,${a})`;
    if (o.log) c.fillRect(o.x, 6, o.w, 14);
    else { c.beginPath(); c.moveTo(o.x - 20, 8); c.lineTo(o.x + 20, 8); c.lineTo(o.x, 38); c.fill(); }
  }
}
function drawAvaRocks(c, st, r) {
  const t = st - (r.t0 || st);
  for (const o of lay.rocks) {
    if (o.t > t) break;
    const at = RS.avaAt(o, t);
    if (!at) continue;
    if (o.log) {
      c.fillStyle = 'rgba(0,0,0,.2)'; c.fillRect(at.x + 6, at.y + 6, o.w, o.r * 2);
      c.fillStyle = '#8a5a2b'; c.beginPath(); c.roundRect(at.x, at.y - o.r, o.w, o.r * 2, o.r); c.fill();
      c.strokeStyle = '#5e3b1a'; c.lineWidth = 3;
      for (let x = at.x + 30; x < at.x + o.w - 20; x += 50) { c.beginPath(); c.moveTo(x, at.y - o.r + 4); c.lineTo(x + 14, at.y + o.r - 4); c.stroke(); }
      c.fillStyle = '#c49a6c'; c.beginPath(); c.ellipse(at.x + o.w - 6, at.y, 8, o.r - 3, 0, 0, TAU); c.fill();
    } else {
      const roll = (t - o.t) / 1000 * o.v / o.r;
      c.fillStyle = 'rgba(0,0,0,.22)'; c.beginPath(); c.ellipse(at.x + 6, at.y + o.r * 0.6, o.r, o.r * 0.4, 0, 0, TAU); c.fill();
      c.save(); c.translate(at.x, at.y); c.rotate(roll);
      c.fillStyle = '#6d6a75'; c.beginPath();
      for (let k = 0; k < 9; k++) { const a = k / 9 * TAU, rr = o.r * (0.85 + ((k * 37) % 10) / 60); c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      c.fill(); c.fillStyle = '#8f8c99'; c.beginPath(); c.arc(-o.r * 0.25, -o.r * 0.25, o.r * 0.35, 0, TAU); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(o.r * 0.2, -o.r * 0.5, o.r * 0.2, 0, TAU); c.fill();
      c.restore();
    }
  }
}

// Hook Arena
function drawHook(c, st, r) {
  const H = RS.HOOK, t = st - (r.t0 || st), pit = RS.hookPit(t);
  c.fillStyle = '#2b0a05'; c.fillRect(-1200, -1200, 3800, 3800);
  for (let i = 0; i < 30; i++) { const a = i * 2.1 + st / 5000, d = 640 + (i % 6) * 70; c.fillStyle = `rgba(255,${80 + (i % 4) * 30},20,${0.2 + 0.12 * Math.sin(st / 400 + i)})`; c.beginPath(); c.ellipse(H.cx + Math.cos(a) * d, H.cy + Math.sin(a) * d, 110, 50, a, 0, TAU); c.fill(); }
  c.fillStyle = '#3e3540'; c.beginPath(); c.arc(H.cx, H.cy + 18, H.r, 0, TAU); c.fill();
  const g = c.createRadialGradient(H.cx - 160, H.cy - 160, 40, H.cx, H.cy, H.r);
  g.addColorStop(0, '#8d8196'); g.addColorStop(1, '#5d5266');
  c.fillStyle = g; c.beginPath(); c.arc(H.cx, H.cy, H.r, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(0,0,0,.18)'; c.lineWidth = 3;
  for (let k = 0; k < 16; k++) { const a = k / 16 * TAU; c.beginPath(); c.moveTo(H.cx + Math.cos(a) * (pit + 30), H.cy + Math.sin(a) * (pit + 30)); c.lineTo(H.cx + Math.cos(a) * H.r, H.cy + Math.sin(a) * H.r); c.stroke(); }
  c.strokeStyle = '#ffd23f'; c.lineWidth = 6; c.beginPath(); c.arc(H.cx, H.cy, H.r - 3, 0, TAU); c.stroke();
  const lg = c.createRadialGradient(H.cx, H.cy, 10, H.cx, H.cy, pit);
  lg.addColorStop(0, '#ffe066'); lg.addColorStop(0.5, '#ff7a1a'); lg.addColorStop(1, '#c2200a');
  c.fillStyle = '#1a0603'; c.beginPath(); c.arc(H.cx, H.cy, pit + 14, 0, TAU); c.fill();
  c.fillStyle = lg; c.beginPath(); c.arc(H.cx, H.cy, pit, 0, TAU); c.fill();
  for (let i = 0; i < 8; i++) { const a = i * 0.8 + st / 1500, d = pit * (0.2 + (i % 4) * 0.2), s2 = 8 + 6 * Math.sin(st / 200 + i); c.fillStyle = 'rgba(255,240,150,.6)'; c.beginPath(); c.arc(H.cx + Math.cos(a) * d, H.cy + Math.sin(a) * d, Math.max(2, s2), 0, TAU); c.fill(); }
}
function drawHookLines(c, st) {
  const now = performance.now();
  hooks = hooks.filter(h => now - h.at < 420);
  for (const h of hooks) {
    const k = Math.min(1, (now - h.at) / 120), back = now - h.at > 200 ? 1 - (now - h.at - 200) / 220 : 1;
    const ex = h.x + (h.x2 - h.x) * k * back, ey = h.y + (h.y2 - h.y) * k * back;
    c.strokeStyle = '#d9d2c3'; c.lineWidth = 3; c.setLineDash([6, 4]); c.beginPath(); c.moveTo(h.x, h.y - 20); c.lineTo(ex, ey - 20); c.stroke(); c.setLineDash([]);
    c.font = '26px serif'; c.textAlign = 'center'; c.fillText('🪝', ex, ey - 10);
  }
}

// ---------- the frame ----------
let cv, cx, W = 0, H = 0, dpr = 1;
function resize() {
  const box = $('ryGame');
  if (!box) return false;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = box.clientWidth, h = box.clientHeight;
  if (w !== W || h !== H) { W = w; H = h; cv.width = w * dpr; cv.height = h * dpr; }
  return true;
}

const r0 = () => S && S.round ? S.round.mode : '';
function beans(st) {
  // everyone to draw this frame: [ { ...bean, layer, sortY } ]
  const out = [], rt = st - 130, t = performance.now() / 1000;
  for (const [tag, n] of net) {
    if (S.me && tag === S.me.id) continue;
    const s = sample(tag, rt), p = playerOf(tag);
    if (!s || !p || (s[5] & 2)) continue;
    const moved = Math.hypot(s[1] - (n.lx ?? s[1]), s[2] - (n.ly ?? s[2]));
    n.walk = moved > 0.4 ? n.walk + moved * 0.06 : n.walk * 0.8; n.lx = s[1]; n.ly = s[2];
    out.push({ tag, x: s[1], y: s[2], z: s[3], f: s[4], color: p.color, hat: p.hat, hero: p.hero, skin: p.skin, run: moved > 0.4, name: p.name, walk: n.walk, bomb: !!(s[5] & 1) && r0() !== 'virus', inf: !!(s[5] & 1) && r0() === 'virus', cure: !!(s[5] & 16), q: !!(s[5] & 4), layer: (s[5] & 8) ? 0 : 1, prog: s[6] || 0, t });
  }
  if (S.me && S.me.inRound && !(me.flag & 2) && !S.me.out) {
    out.push({ tag: S.me.id, x: me.x, y: me.y, z: me.z, f: me.f, color: S.me.color, hat: S.me.hat, hero: S.me.hero, skin: S.me.skin, run: Math.hypot(me.vx, me.vy) > 25, name: S.me.name, walk: me.walk, bomb: !!(me.flag & 1) && r0() !== 'virus', inf: !!(me.flag & 1) && r0() === 'virus', cure: !!(me.flag & 16), q: !!(me.flag & 4), prog: me.prog,
      layer: (me.flag & 8) ? 0 : 1, me: true, stun: performance.now() < me.stunUntil, t, pit: performance.now() < me.pitUntil });
  }
  return out.sort((a, b) => a.y - b.y);
}

function camTarget(list, r) {
  const mine = list.find(b => b.me);
  if (mine) return mine;
  if (spect) { const s = list.find(b => b.tag === spect); if (s) return s; }
  const race = MODES[r.mode].kind === 'race' || r.mode === 'run';
  const alive = list.filter(b => !b.q || race);
  if (!alive.length) return { x: lay.w / 2, y: lay.h / 2 };
  const best = race ? alive.filter(b => !b.q).sort((a, b) => b.x - a.x)[0] || alive[0] : alive[0];
  spect = best.tag;
  return best;
}

function render(st) {
  if (!resize()) return;
  const r = S.round, c = cx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const list = beans(st);
  const tg = camTarget(list, r);
  const VIEW = { pixel: [1450, 1050], virus: [1300, 980], run: [1300, 800], bowl: [1450, 1060], avalanche: [1250, 1000], hook: [1300, 1300], hill: [1250, 950], coins: [1250, 950], meteor: [1300, 1000], lights: [1350, 950], obstacle: [1300, 820], bomb: [1250, 950], tiles: [1150, 1050], safe: [1000, 1000], glass: [1300, 820], jump: [1080, 1080] };
  const ar = r.mode === 'arena' ? Math.max(700, RS.arenaRadius(st - (r.t0 || st)) * 2 + 260) : 0;
  const [vw, vh] = r.mode === 'arena' ? [ar, ar] : VIEW[r.mode];
  const want = Math.max(0.5, Math.min(1.2, Math.min(W / vw, H / vh)));
  cam.s += (want - cam.s) * (Math.abs(want - cam.s) > 0.3 ? 1 : 0.05);
  const lead = (r.mode === 'lights' || r.mode === 'obstacle' || r.mode === 'glass' || r.mode === 'run') ? Math.min(200, W / cam.s * 0.18) : 0;
  let gx = tg.x + lead, gy = tg.y;
  if (r.mode === 'pixel') { const half = W / 2 / cam.s; gx = half * 2 >= lay.w ? lay.w / 2 : Math.max(half - 30, Math.min(lay.w - half + 30, tg.x)); gy = lay.h / 2 - 90; } else if (r.mode === 'safe' || r.mode === 'arena' || r.mode === 'jump' || r.mode === 'hill' || r.mode === 'coins' || r.mode === 'meteor' || r.mode === 'bowl' || r.mode === 'hook' || r.mode === 'virus') { gx = lay.w / 2 * 0.6 + tg.x * 0.4; gy = lay.h / 2 * 0.6 + tg.y * 0.4; }
  cam.x += (gx - cam.x) * 0.12; cam.y += (gy - cam.y) * 0.12;
  if (Math.abs(gx - cam.x) > 1500 || Math.abs(gy - cam.y) > 1500) { cam.x = gx; cam.y = gy; }
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  c.save();
  const sh = shake > 0 ? (Math.random() - 0.5) * shake : 0; shake = Math.max(0, shake - 0.4);
  c.translate(W / 2 + sh, H / 2 + sh);
  c.scale(cam.s, cam.s);
  c.translate(-cam.x, -cam.y);
  let light = null;
  if (r.mode === 'lights') light = drawLights(c, st, r);
  else if (r.mode === 'bomb') drawBombArena(c);
  else if (r.mode === 'obstacle') drawCourse(c, st, r);
  else if (r.mode === 'safe') drawSafe(c, st, r);
  else if (r.mode === 'arena') drawArena(c, st, r);
  else if (r.mode === 'glass') drawGlass(c, st, r);
  else if (r.mode === 'hill' || r.mode === 'coins' || r.mode === 'meteor') drawYard(c, st, r);
  else if (r.mode === 'run') drawRun(c, st, r);
  else if (r.mode === 'bowl') drawBowl(c, st, r);
  else if (r.mode === 'avalanche') drawAva(c, st, r);
  else if (r.mode === 'hook') drawHook(c, st, r);
  else if (r.mode === 'pixel') drawPixel(c, st, r);
  else if (r.mode === 'virus') drawVirus(c, st);
  else if (r.mode === 'jump') drawJump(c, st, r, 0);
  const drawList = arr => {
    if (r.mode === 'virus') for (const b of arr) virusAura(c, b, st);
    for (const b of arr) drawBean(c, { ...b, alpha: b.q ? 0.55 : b.pit ? Math.max(0, (me.pitUntil - performance.now()) / 800) : 1, scale: b.pit ? Math.max(0.2, (me.pitUntil - performance.now()) / 800) : (b.layer === 0 && r.mode === 'tiles' ? 0.88 : 1) });
    for (const b of arr) drawName(c, b.x, b.y, b.z, (b.tag && teamTag[b.tag] ? teamTag[b.tag].emoji + ' ' : '') + b.name, !!b.me, b.q ? ' ✓' : b.inf ? ' 🦠' : b.cure ? ' 💉' : r.mode === 'pixel' ? ` ⭐${b.prog || 0}` : r.mode === 'coins' ? ` 🪙${b.prog || 0}` : r.mode === 'hill' ? ` ${Math.round((b.prog || 0) * 10000 / RS.HILL.goal)}%` : '', b.bomb);
  };
  if (r.mode === 'tiles') {
    c.fillStyle = '#120c2e'; c.fillRect(-1200, -1200, lay.w + 2400, lay.h + 2400);
    for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(255,255,255,${0.15 + (i % 6) / 12})`; c.fillRect((i * 173) % (lay.w + 1200) - 600, (i * 311) % (lay.h + 1200) - 600, 2, 2); }
    drawTiles(c, 0, st, false);
    drawList(list.filter(b => b.layer === 0));
    drawTiles(c, 1, st, !!(me.flag & 8) && S.me.inRound);
    drawList(list.filter(b => b.layer === 1));
  } else if (r.mode === 'jump') {
    drawList(list.filter(b => b.z <= 12));
    drawJump(c, st, r, 1);
    drawList(list.filter(b => b.z > 12));
  } else drawList(list);
  if (r.mode === 'meteor') drawMeteorRocks(c, st, r);
  if (r.mode === 'bowl') drawBowlBalls(c, st, r);
  if (r.mode === 'avalanche') drawAvaRocks(c, st, r);
  if (r.mode === 'run') drawRunWall(c, st, r);
  if (r.mode === 'hook') drawHookLines(c, st);
  // particles
  const dt = 1 / 60;
  parts = parts.filter(p => (p.life -= dt) > 0);
  for (const p of parts) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
    c.globalAlpha = Math.max(0, p.life / p.max);
    if (p.text) { c.font = `900 ${p.size}px Inter, sans-serif`; c.textAlign = 'center'; c.fillStyle = p.color; c.fillText(p.text, p.x, p.y); }
    else { c.fillStyle = p.color; c.beginPath(); c.arc(p.x, p.y, p.size, 0, TAU); c.fill(); }
  }
  c.globalAlpha = 1;
  c.restore();
  // vignette, and a red edge while you hold the bomb or the light is red
  const v = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  const danger = (me.flag & 1) && S.phase === 'play' ? 0.35 + 0.2 * Math.sin(performance.now() / 120) : light && light.s === 'r' ? 0.3 : 0;
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, danger ? `rgba(200,20,20,${danger})` : 'rgba(0,0,0,.45)');
  c.fillStyle = v; c.fillRect(0, 0, W, H);
  return { light, list };
}

// ---------- HUD ----------
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
let lastLight = '', lastSec = 0;
function hud(st, info) {
  const r = S.round, M = MODES[r.mode];
  $('ryMode').innerHTML = `<span>${M.icon}</span> ${esc(M.name)} <small>Round ${S.roundNo}/${S.plan.length}</small>`;
  $('ryTimer').textContent = S.phase === 'play' ? fmt(r.endAt - st) : S.phase === 'results' ? `Next in ${Math.max(0, Math.ceil((S.deadline - st) / 1000))}` : '';
  $('ryTimer').classList.toggle('low', S.phase === 'play' && r.endAt - st < 10000);
  $('ryCount').innerHTML = S.points ? (M.kind === 'race' ? `✅ <b>${r.qualified}</b> finished` : `👥 <b>${r.left}</b> left`) + (S.me && S.me.points != null ? ` · ⭐ ${S.me.points}` : '') : M.kind === 'race' ? `✅ <b>${r.qualified}</b>/${r.keep} qualified` : M.kind === 'final' ? `👥 <b>${r.left}</b> left` : `👥 <b>${r.left}</b> left · ${r.keep} go through`;
  // banner per mode
  let ban = '', cls = '';
  if (S.phase === 'play') {
    if (r.mode === 'lights' && info.light) {
      const s = info.light.s;
      ban = s === 'g' ? '🟢 GREEN LIGHT · RUN!' : s === 'w' ? '🟡 It\'s turning…' : '🔴 RED LIGHT · FREEZE!';
      cls = s === 'g' ? 'go' : s === 'w' ? 'warn' : 'stop';
      if (s !== lastLight) { if (s === 'r') sfx.light(true); if (s === 'g' && lastLight) sfx.light(false); lastLight = s; }
    } else if (r.mode === 'bomb') {
      if (r.fuseAt) { const left = r.fuseAt - st; ban = `💣 Boom in ${Math.max(0, Math.ceil(left / 1000))}s${(me.flag & 1) ? ' · YOU HAVE A BOMB! Tag someone!' : ''}`; cls = (me.flag & 1) ? 'stop' : left < 5000 ? 'warn' : ''; }
      else ban = 'Next bombs coming…';
    } else if (r.mode === 'safe' && r.cyc) {
      const c = r.cyc;
      if (st < c.dropAt) { const left = c.dropAt - st; ban = `Find <b class="ry-sym">${c.target}</b> · ${(left / 1000).toFixed(1)}s`; cls = left < 1500 ? 'stop' : 'warn'; const sec = Math.ceil(left / 1000); if (sec !== lastSec && sec <= 3) { lastSec = sec; sfx.tick(); } }
      else if (st < c.backAt) { ban = `${c.target} only!`; cls = 'stop'; }
      else ban = 'Shuffling…';
    } else if (r.mode === 'tiles') ban = (me.flag & 8) ? '⚠️ Bottom floor! One more fall and you\'re out' : 'Keep moving!';
    else if (r.mode === 'arena') { const rad = RS.arenaRadius(st - r.t0); ban = rad < 620 ? '🔥 The arena is shrinking!' : '👑 Last one standing wins'; cls = rad < 620 ? 'warn' : ''; }
    else if (r.mode === 'obstacle' && st - r.t0 < 6000) ban = 'Jump the red bars · avoid the pits';
    else if (r.mode === 'hill') {
      const z = RS.hillAt(r.seed, st - r.t0), mine = S.me && S.me.inRound && !(me.flag & 6), pct = Math.round(me.prog * 10000 / RS.HILL.goal);
      const inZone = mine && Math.hypot(me.x - z.x, me.y - z.y) < z.r;
      ban = mine ? `👑 Crown meter ${pct}%${inZone ? ' · filling!' : ' · get in the zone!'}` : z.moving ? '👑 The zone is moving…' : '';
      cls = inZone ? 'go' : '';
    } else if (r.mode === 'coins') {
      const mine = S.me && S.me.inRound && !(me.flag & 6);
      ban = mine ? `🪙 ${me.prog} / ${RS.COIN.goal} coins` : ''; cls = me.prog >= RS.COIN.goal - 2 && mine ? 'go' : '';
    } else if (r.mode === 'meteor') {
      const t = st - r.t0, mine = S.me && S.me.inRound && !(me.flag & 6);
      const under = mine && lay.meteors.some(([mt, x, y, rad]) => mt > t && mt - RS.METEOR.warn < t && Math.hypot(me.x - x, me.y - y) < rad + 6);
      ban = under ? '⚠️ MOVE! A meteor is coming down on you!' : t < 6000 ? 'Stay out of the red shadows!' : '';
      cls = under ? 'stop' : '';
    }
    else if (r.mode === 'run') {
      const gap = me.x - RS.runWall(st - r.t0), mine = S.me && S.me.inRound && !(me.flag & 6);
      ban = mine ? `🧱 The wall is ${Math.max(0, Math.round(gap / 10))}m behind you` : '🧱 The wall keeps getting faster';
      cls = mine && gap < 350 ? 'stop' : mine && gap < 800 ? 'warn' : '';
    }
    else if (r.mode === 'bowl' && st - r.t0 < 6000) ban = 'Watch the red arrows at the edges · jump the small balls';
    else if (r.mode === 'avalanche') { const mine = S.me && S.me.inRound && !(me.flag & 6); ban = mine && me.y > RS.AVA.snow - 200 ? '⚠️ Push uphill! You are sliding into the snow' : st - r.t0 < 6000 ? 'Push uphill · dodge the boulders · jump the logs' : ''; cls = mine && me.y > RS.AVA.snow - 200 ? 'stop' : ''; }
    else if (r.mode === 'pixel' && r.pix) {
      const X = r.pix, mine = S.me && S.me.inRound && !(me.flag & 6);
      if (st < X.askAt) ban = `🔍 Picture ${X.i + 1} of ${X.n} coming up…`;
      else if (X.ans == null) {
        const left = Math.max(0, Math.ceil((X.revealAt - st) / 1000));
        ban = X.mine != null ? `🔒 Locked in: <b>${esc(X.opts[X.mine])}</b> · ${left}s` : mine ? `🔍 Picture ${X.i + 1}/${X.n} · stand on an answer and press DIVE · ${left}s` : `🔍 Picture ${X.i + 1}/${X.n} · ${X.locked} locked in · ${left}s`;
        cls = X.mine != null ? 'go' : left <= 3 ? 'warn' : '';
        if (left !== lastSec && left <= 3 && left > 0) { lastSec = left; sfx.tick(); }
      } else {
        const right = X.mine === X.ans;
        ban = X.mine == null ? `It was <b>${esc(X.opts[X.ans])}</b>` : right ? `✅ Right! It was <b>${esc(X.opts[X.ans])}</b> · +${X.gain}` : `❌ It was <b>${esc(X.opts[X.ans])}</b>`;
        cls = X.mine == null ? '' : right ? 'go' : 'stop';
      }
    }
    else if (r.mode === 'virus') {
      const mine = S.me && S.me.inRound && !(me.flag & 6);
      ban = !mine ? '🦠 Infected players spread it by touch · 💉 cures heal them' : (me.flag & 1) ? '🦠 You are infected! Tag survivors · get cured before time runs out' : (me.flag & 16) ? '💉 You have a cure! Touch an infected player to heal them' : '🏃 Stay healthy! Grab a 💉 cure';
      cls = mine && (me.flag & 1) ? 'stop' : mine && (me.flag & 16) ? 'go' : '';
    }
    else if (r.mode === 'hook' && st - r.t0 < 7000) ban = '🪝 DIVE throws your hook · pull rivals into the lava';
    else if (r.mode === 'glass' && st - r.t0 < 7000) ban = 'Jump across · wrong panel = back to the start';
    else if (r.mode === 'jump') { const t = st - r.t0, two = t > RS.JUMP.second - 3000; ban = t < 6000 ? 'Jump the spinning bar!' : two && t < RS.JUMP.second + 3000 ? '⚠️ A second bar is joining!' : ''; cls = two && t < RS.JUMP.second + 3000 ? 'warn' : ''; }
  }
  const b = $('ryBanner');
  b.innerHTML = ban; b.className = 'ry-banner ' + cls; b.classList.toggle('hidden', !ban);
  // spectator bar
  const watching = S.phase === 'play' && (!S.me || !S.me.inRound || (me.flag & 2) || S.me.out);
  const sp = $('rySpec');
  $('ryGame').classList.toggle('watching', !(S.me && S.me.inRound && !(me.flag & 2) && !S.me.out));
  sp.classList.toggle('hidden', !watching);
  if (watching) { const p = spect && playerOf(spect); sp.innerHTML = `👀 Watching <b>${esc(p ? p.name : '…')}</b> <button class="btn" data-spec="-1">◀</button><button class="btn" data-spec="1">▶</button>`; }
  // countdown in the middle
  const ctr = $('ryCenter');
  if (S.phase === 'countdown') {
    const n = Math.ceil((S.deadline - st) / 1000);
    if (ctr.dataset.n !== String(n)) { ctr.dataset.n = n; if (n > 0 && n <= 3) { sfx.tick(); ctr.innerHTML = `<div class="ry-count-big">${n}</div>`; } else if (n > 3) ctr.innerHTML = `<div class="ry-ready">Get ready!</div>`; }
  } else if (S.phase === 'play' && st - r.t0 < 900) {
    if (ctr.dataset.n !== 'go') { ctr.dataset.n = 'go'; ctr.innerHTML = '<div class="ry-count-big go">GO!</div>'; sfx.go(); }
  } else if (S.phase === 'play' && flash && performance.now() < flash.until) {
    if (ctr.dataset.n !== flash.key) { ctr.dataset.n = flash.key; ctr.innerHTML = flash.html; }
  } else if (S.phase === 'play' && ctr.dataset.n !== '') { ctr.dataset.n = ''; ctr.innerHTML = ''; }
}

function introHTML(v) {
  const r = v.round, M = MODES[r.mode];
  const meter = r.mode === 'pixel' ? 'score highest' : r.mode === 'hill' ? 'fill their crown meter' : r.mode === 'coins' ? `collect ${RS.COIN.goal} coins` : 'finish';
  const goal = v.points ? (M.kind === 'final' ? 'Last round · the survivors score the most points' : 'Everyone plays · points for your placing') : M.kind === 'race' ? `The first <b>${r.keep}</b> of ${r.startCount} to ${meter} go through` : M.kind === 'final' ? `<b>${r.startCount}</b> finalists · last one standing wins` : `<b>${r.keep}</b> of ${r.startCount} go through`;
  const watching = !v.me || !v.me.inRound;
  return `<div class="ry-card ry-intro">
    <small>Round ${v.roundNo} of ${v.plan.length}${M.kind === 'final' ? ' · THE FINAL' : ''}</small>
    <div class="ry-icon">${M.icon}</div><h1>${esc(M.name)}</h1>
    <ul>${M.rules.map(x => `<li>${esc(x).replace('{keep}', r.keep)}</li>`).join('')}</ul>
    <div class="ry-goal">${goal}</div>
    ${watching ? '<p class="muted">You\'re watching this round.</p>' : ''}
    <small class="muted">Starts in <b>${Math.max(0, Math.ceil((v.deadline - Party.now()) / 1000))}</b>s</small></div>`;
}
function chip(tag) { const p = playerOf(tag), t = teamTag[tag]; return p ? `<span class="ry-chip">${avatar(p)}${t ? t.emoji + ' ' : ''}${esc(p.name)}</span>` : ''; }
function scoreTable(v, table) {
  const rows = table.slice().sort((a, b) => a.place - b.place).slice(0, 12);
  const tot = id => { const p = playerOf(id); return p && p.points != null ? p.points : 0; };
  return `<table class="ry-score"><thead><tr><th>#</th><th>Player</th><th>Round</th><th>Total</th></tr></thead><tbody>
    ${rows.map(x => `<tr class="${v.me && x.id === v.me.id ? 'me' : ''}"><td>${x.place}</td><td>${chip(x.id)}</td><td class="plus">+${x.pts}</td><td><b>${tot(x.id)}</b></td></tr>`).join('')}</tbody></table>
    ${table.length > 12 ? `<p class="muted small">…and ${table.length - 12} more</p>` : ''}`;
}
function resultsHTML(v) {
  const r = v.round, res = r.result, mine = v.me && v.me.id;
  const through = res.q.includes(mine), out = res.out.includes(mine);
  const next = v.plan[v.roundNo], NM = next && MODES[next];
  const myRow = res.table && res.table.find(x => x.id === mine);
  return `<div class="ry-card ry-results">
    <small>Round ${v.roundNo} · ${esc(MODES[r.mode].name)}</small>
    <h1 class="${v.points ? '' : through ? 'yes' : out ? 'no' : ''}">${v.points ? (myRow ? `You placed ${ord(myRow.place)} · +${myRow.pts}` : 'Round over') : through ? '✅ You\'re through!' : out ? '❌ Eliminated' : 'Round over'}</h1>
    ${v.points && res.table ? scoreTable(v, res.table) : `<h3>Through (${res.q.length})</h3><div class="ry-chips">${res.q.map(chip).join('')}</div>
    ${res.out.length ? `<h3>Out this round (${res.out.length})</h3><div class="ry-chips out">${res.out.map(chip).join('')}</div>` : '<p class="muted">Nobody was knocked out this round.</p>'}`}
    ${v.tscore ? `<h3>Squads</h3>${TeamsUI.boardHTML(v.teams, v.tscore)}` : ''}
    ${NM ? `<div class="ry-next">Next: <b>${NM.icon} ${esc(NM.name)}</b>${NM.kind === 'final' ? ' · the final!' : ''}</div>` : ''}</div>`;
}

// ---------- screens ----------
function gameHTML() {
  return `<div class="ry-game" id="ryGame">
    <canvas id="ryCv"></canvas>
    <div class="ry-top"><div class="ry-mode" id="ryMode"></div><div class="ry-timer" id="ryTimer"></div><div class="ry-count" id="ryCount"></div></div>
    <div class="ry-banner hidden" id="ryBanner"></div>
    <div class="ry-feed" id="ryFeed"></div>
    <div class="ry-spec hidden" id="rySpec"></div>
    <div class="ry-center" id="ryCenter"></div>
    <div class="ry-overlay hidden" id="ryOverlay"></div>
    <div class="ry-pad" id="ryPad">
      <div class="ry-joy" id="ryJoy"><div class="ry-joy-ring" id="ryRing"><i id="ryKnob"></i></div></div>
      <div class="ry-btns"><button id="ryDive" type="button">DIVE</button><button id="ryJump" type="button">JUMP</button></div>
    </div>
    <div class="ry-keys"><span>${keysHint()}</span><button type="button" class="ry-keybtn" id="ryKeysBtn" title="Change your keys">⌨️</button></div>
  </div>`;
}
function bindGame() {
  cv = $('ryCv'); cx = cv.getContext('2d');
  $('ryKeysBtn').onclick = openControls;
  const zone = $('ryJoy'), ring = $('ryRing'), knob = $('ryKnob');
  zone.addEventListener('pointerdown', e => {
    if (joy.id != null) return;
    joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.x = joy.y = 0;
    const b = zone.getBoundingClientRect();
    ring.style.left = (e.clientX - b.left) + 'px'; ring.style.top = (e.clientY - b.top) + 'px'; ring.classList.add('on');
    zone.setPointerCapture(e.pointerId); e.preventDefault();
  });
  zone.addEventListener('pointermove', e => {
    if (e.pointerId !== joy.id) return;
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
    const d = Math.hypot(dx, dy), max = 55;
    if (d > max) { dx = dx / d * max; dy = dy / d * max; }
    joy.x = dx / max; joy.y = dy / max;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const end = e => { if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; ring.classList.remove('on'); };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
  $('ryJump').addEventListener('pointerdown', e => { e.preventDefault(); jumpQ = true; });
  $('ryDive').addEventListener('pointerdown', e => { e.preventDefault(); diveQ = true; });
  $('ryGame').addEventListener('click', e => {
    const b = e.target.closest('[data-spec]');
    if (!b) return;
    const alive = beans(Party.now()).filter(x => !x.me);
    if (!alive.length) return;
    const i = alive.findIndex(x => x.tag === spect);
    spect = alive[(i + +b.dataset.spec + alive.length) % alive.length].tag;
  });
}

function lookHTML(v) {
  const mine = v.players.find(p => p.id === v.me.id) || v.me;
  return `<div class="ry-look"><canvas id="ryPrev" width="150" height="180"></canvas>
    <div class="ry-look-opts">
      <div class="ry-heroes">${RS.HEROES.map(h => `<button class="ry-hero ${mine.hero === h ? 'on' : ''}" data-hero="${h}" type="button" title="${RS.HERO_NAMES[h]}"><canvas width="64" height="76" data-heroprev="${h}"></canvas><small>${RS.HERO_NAMES[h]}</small></button>`).join('')}</div>
      <div class="ry-row"><span class="muted small">Skin</span><div class="ry-colors">${RS.SKINS.map(c => `<button class="ry-col ${mine.skin === c ? 'on' : ''}" style="--c:${c}" data-skin="${c}" type="button" aria-label="skin tone"></button>`).join('')}</div></div>
      <div class="ry-row"><span class="muted small">Colour</span><div class="ry-colors">${RS.COLORS.map(c => `<button class="ry-col ${mine.color === c ? 'on' : ''}" style="--c:${c}" data-color="${c}" type="button" aria-label="colour"></button>`).join('')}</div></div>
      ${mine.hero === 'runner' ? `<div class="ry-row"><span class="muted small">Hat</span><div class="ry-hats">${RS.HATS.map(h => `<button class="ry-hat ${mine.hat === h ? 'on' : ''}" data-hat="${h}" type="button" title="${h}"><canvas width="56" height="56" data-hatprev="${h}"></canvas></button>`).join('')}</div></div>` : ''}
    </div></div>`;
}
function botsHTML(v) {
  const n = v.players.filter(p => p.bot).length, room = v.settings.maxPlayers - v.players.length;
  if (!v.isHost) return n ? `<p class="muted small">🤖 ${n} bot${n > 1 ? 's' : ''} playing (${esc({ easy: 'easy', normal: 'normal', hard: 'hard' }[v.settings.botSkill] || '')}).</p>` : '';
  return `<div class="ry-bots"><h3>🤖 Play with bots <small class="muted">${n} in the room</small></h3>
    <div class="ry-bot-btns"><button type="button" class="btn" data-bots="1" ${room < 1 ? 'disabled' : ''}>+1 bot</button><button type="button" class="btn" data-bots="5" ${room < 1 ? 'disabled' : ''}>+5</button><button type="button" class="btn" data-bots="${Math.max(1, room)}" ${room < 1 ? 'disabled' : ''}>Fill to ${v.settings.maxPlayers}</button><button type="button" class="btn" data-bots="clear" ${n ? '' : 'disabled'}>Remove all</button></div>
    <div class="seg rc-seg">${[['easy', '😊 Easy'], ['normal', '😐 Normal'], ['hard', '😈 Hard']].map(([k, l]) => `<button type="button" data-botskill="${k}" class="${v.settings.botSkill === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="muted small">Bots play every mini-game. They don't count toward the Hall of Fame. Tap × on a bot to remove it.</p></div>`;
}
function bindBots() {
  document.querySelectorAll('[data-bots]').forEach(b => b.onclick = () => Party.emit('ry:bots', b.dataset.bots === 'clear' ? { clear: true } : { add: +b.dataset.bots }));
  document.querySelectorAll('[data-botskill]').forEach(b => b.onclick = () => Party.emit('ry:bots', { skill: b.dataset.botskill }));
}
function planHTML(v) {
  const sel = v.settings.modes, shuf = v.settings.order === 'shuffle';
  const card = (m, on, label) => {
    const M = MODES[m];
    return `<button type="button" class="ry-plan-card ${m === 'arena' ? 'final' : ''} ${on ? 'on' : 'off'} ${v.isHost && m !== 'arena' ? 'can' : ''}" ${v.isHost && m !== 'arena' ? `data-toggle="${m}"` : ''} title="${esc(M.rules.join(' ').replace('{keep}', 'top'))}">
      <small>${label}</small><span>${M.icon}</span><b>${esc(M.name)}</b>${m !== 'arena' ? `<i class="ry-tick">${on ? '✓' : '+'}</i>` : ''}</button>`;
  };
  const all = RS.PRE.map(m => card(m, sel.includes(m), sel.includes(m) ? (shuf ? 'Round ?' : `Round ${sel.indexOf(m) + 1}`) : 'Off'));
  all.push(card('arena', true, `Round ${sel.length + 1} · Final`));
  return all.join('');
}
function settingsHTML(v) {
  const s = v.settings, dis = v.isHost ? '' : 'disabled';
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const L = { quick: 'Quick', standard: 'Standard', full: 'Everything' };
  return `<h3>Win by</h3><div class="seg rc-seg">${[['elim', '💀 Elimination'], ['points', '⭐ Highest score']].map(([k, n]) => `<button type="button" data-set="win" data-val="${k}" class="${s.win === k ? 'on' : ''}" ${dis}>${n}</button>`).join('')}</div>
    <p class="muted small ry-note">${s.win === 'points' ? 'Everyone plays every round. Placings earn points (12, 10, 8, 7…) and the most points at the end wins.' : 'Each round sends players home. The last one standing in the Battle Arena wins.'}</p>
    <h3>Rounds <small class="muted">${s.modes.length + 1} in total</small></h3><div class="seg rc-seg">${Object.keys(L).map(k => `<button type="button" data-set="length" data-val="${k}" class="${same(s.modes, v.playlists[k]) ? 'on' : ''}" ${dis}>${L[k]}</button>`).join('')}</div>
    <h3>Round order</h3><div class="seg rc-seg">${[['classic', 'As listed'], ['shuffle', 'Shuffle']].map(([k, n]) => `<button type="button" data-set="order" data-val="${k}" class="${s.order === k ? 'on' : ''}" ${dis}>${n}</button>`).join('')}</div>
    ${v.isHost ? '' : '<p class="muted small">The host picks these.</p>'}`;
}
function chipsHTML(v) {
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === v.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${v.isHost && p.id !== v.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function lobbyHTML(v) {
  return `<div class="ry-lobby">
    <div class="glass ry-lobby-main">
      <h2>👑 Party Royale</h2>
      <p class="muted">A knockout tournament of mini-games for up to 30 players. Every round sends some players home, until the last few battle on a shrinking platform for the crown.</p>
      <div class="ry-plan" id="ryPlan">${planHTML(v)}</div>
      <p class="muted small">${v.isHost ? 'Tap a mini-game to add it or take it out. The Battle Arena is always the final.' : 'The host picks the mini-games.'}</p>
      <h3>How to play <button type="button" class="btn ry-ctrl-btn" id="ryCtrlBtn">⌨️ Change keys</button></h3>
      <ul class="rc-how" id="ryHowKeys">${howKeysHTML()}</ul>
    </div>
    <div class="glass ry-lobby-side">
      ${Party.inviteHTML()}
      <div class="qz-pcount"><b id="ryN">${v.players.length}</b> / ${v.settings.maxPlayers} players</div>
      <div class="qz-chips" id="ryPlayers">${chipsHTML(v)}</div>
      <div id="ryBots">${botsHTML(v)}</div>
      <h3>Your hero</h3><div id="ryLookBox">${lookHTML(v)}</div>
      <div id="rySet">${settingsHTML(v)}</div>
      <div id="ryTeams">${squadsHTML(v)}</div>
      ${v.isHost ? `<button class="btn primary wide shine" id="startBtn" ${v.players.filter(p => p.connected).length < 2 ? 'disabled' : ''}>👑 Start the tournament</button>
        <p class="muted small ry-need ${v.players.filter(p => p.connected).length < 2 ? '' : 'hidden'}">You need at least 2 players to start. Send friends the invite link above, or add bots below.</p>` : '<p class="muted">Waiting for the host to start…</p>'}
    </div>
  </div>`;
}
// squads (team mode)
function squadsHTML(v) {
  return TeamsUI.settingsHTML(v.teams, v.isHost, { label: 'Squads', note: v.settings.win === 'points'
    ? "Everyone plays every round. A squad's score is the average of its members' points."
    : 'A squad goes through if any member qualifies. The last squad standing in the Battle Arena wins. Needs 4+ players.' })
    + TeamsUI.teamsHTML(v.teams);
}
const teamTag = {};
function syncTeamTags(v) {
  for (const k in teamTag) delete teamTag[k];
  for (const t of (v.teams && v.teams.list) || []) for (const m of t.members) teamTag[m] = t;
}
function bindLobby() {
  const st = $('stage');
  TeamsUI.bind(st, TeamsUI.socketSend(Party.socket));
  if ($('ryCtrlBtn')) $('ryCtrlBtn').onclick = openControls;
  bindBots();
  st.querySelectorAll('[data-set]').forEach(b => b.onclick = () => Party.emit('ry:settings', { [b.dataset.set]: b.dataset.val }));
  st.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => Party.emit('ry:settings', { toggle: b.dataset.toggle }));
  st.querySelectorAll('[data-color]').forEach(b => b.onclick = () => Party.emit('ry:look', { color: b.dataset.color }));
  st.querySelectorAll('[data-hat]').forEach(b => b.onclick = () => Party.emit('ry:look', { hat: b.dataset.hat }));
  st.querySelectorAll('[data-hero]').forEach(b => b.onclick = () => Party.emit('ry:look', { hero: b.dataset.hero }));
  st.querySelectorAll('[data-skin]').forEach(b => b.onclick = () => Party.emit('ry:look', { skin: b.dataset.skin }));
  if ($('startBtn')) $('startBtn').onclick = () => Party.emit('host:start');
  drawPreviews();
}
function drawPreviews() {
  if (!S || !S.me) return;
  const mine = S.players.find(p => p.id === S.me.id) || S.me, t = performance.now() / 1000;
  const look = { color: mine.color, hat: mine.hat, hero: mine.hero, skin: mine.skin };
  const pv = $('ryPrev');
  if (pv) {
    const c = pv.getContext('2d');
    c.clearRect(0, 0, 150, 180);
    c.save(); c.translate(75, 160); c.scale(2.2, 2.2);
    const turn = Math.floor(t / 2.5) % 4, f = [Math.PI / 2, 0, -Math.PI / 2, Math.PI][turn];
    drawBean(c, { ...look, x: 0, y: 0, z: Math.max(0, Math.sin(t * 3)) * 6 * (turn === 0 ? 1 : 0), f, walk: t * 9, run: turn !== 0, t });
    c.restore();
  }
  const key = JSON.stringify(look);
  document.querySelectorAll('[data-hatprev]').forEach(cvs => {
    if (cvs.dataset.done === key) return;
    cvs.dataset.done = key;
    const c = cvs.getContext('2d');
    c.clearRect(0, 0, 56, 56); c.save(); c.translate(28, 96); c.scale(1.6, 1.6);
    drawBean(c, { ...look, hat: cvs.dataset.hatprev, x: 0, y: 0, z: 0, f: Math.PI / 2, walk: 0, t: 0.3 });
    c.restore();
  });
  document.querySelectorAll('[data-heroprev]').forEach(cvs => {
    if (cvs.dataset.done === key) return;
    cvs.dataset.done = key;
    const c = cvs.getContext('2d');
    c.clearRect(0, 0, 64, 76); c.save(); c.translate(32, 70); c.scale(1.15, 1.15);
    drawBean(c, { ...look, hero: cvs.dataset.heroprev, x: 0, y: 0, z: 0, f: Math.PI / 2, walk: 0, t: 0.3 });
    c.restore();
  });
}

function finalHTML(v) {
  const r = v.result, st = r.standings, badges = v.badges || {}, mine = v.me && st.find(s => s.id === v.me.id), b = mine && badges[mine.id];
  const won = mine && r.winners.includes(mine.id);
  const outIn = x => (x.outMode === 'arena' ? 'the final' : x.outRound ? `round ${x.outRound}` : 'the tournament');
  const survived = x => (r.points ? `${x.place === 1 ? '👑 ' : ''}⭐ ${x.score} pts` : x.place === 1 ? '👑 Champion' : `Out in ${outIn(x)}${x.outMode && MODES[x.outMode] ? ` · ${MODES[x.outMode].icon} ${esc(MODES[x.outMode].name)}` : ''}`);
  const champ = r.teams ? (TeamsUI.champHTML(r, 'Party Royale', r.points ? `${r.teams[0].score} pts average` : 'last squad standing') || '<div class="qz-champ none"><h2>No winner this time</h2></div>') : r.winners.length ? `<div class="qz-champ"><div class="crown">👑</div><small>Party Royale champion${r.winners.length > 1 ? 's' : ''}</small><h2>${esc(st.filter(s => s.place === 1).map(s => s.name).join(' & '))}</h2><span>${r.points ? `Most points after ${r.played} rounds` : `Last one standing after ${r.played} rounds`}</span></div>` : '<div class="qz-champ none"><h2>No winner this time</h2></div>';
  return `<div class="qz-final">
    ${champ}
    ${r.teams ? TeamsUI.resultsHTML(r, v.me && v.me.id, (x, t) => r.points ? `${x} pts avg` : t.place === 1 ? '👑' : `${x} rounds`) : ''}
    ${r.teams ? '' : Party.podiumHTML(st.slice(0, 3), x => (r.points ? `${x.score} pts` : x.place === 1 ? 'Champion' : `Out in ${outIn(x)}`))}
    ${mine ? `<div class="qz-mine big ${won ? 'won' : ''}">${won ? `<div class="qz-youwon">👑 ${r.teams ? 'Your squad won' : 'You won'} Party Royale!</div>` : r.teams ? `Your squad finished <b>${ord(mine.place)}</b> of ${r.teams.length}` : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${survived(mine)}${b ? ' · ' + titleChip(b) : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${v.isHost ? '<button class="btn primary shine" id="startBtn">👑 Play again</button>' : '<p class="muted">Waiting for the host to start a new tournament…</p>'}</div>
    ${v.isHost ? `<div class="glass rc-host-set"><h3>Next tournament</h3><div class="ry-plan" id="ryPlan">${planHTML(v)}</div><div id="rySet">${settingsHTML(v)}</div><div id="ryTeams">${squadsHTML(v)}</div>${botsHTML(v)}</div>` : v.teams && v.teams.on && v.teams.mode === 'pick' ? `<div class="glass rc-host-set"><div id="ryTeams">${squadsHTML(v)}</div></div>` : ''}
    <div class="glass qz-results"><h3>Standings</h3><table class="qz-table"><thead><tr><th>#</th><th>Player</th><th>Result</th></tr></thead><tbody>
      ${st.map(x => `<tr class="${v.me && x.id === v.me.id ? 'me' : ''}"><td>${x.place <= 3 ? MEDAL[x.place - 1] : x.place}</td><td>${avatar(x)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td><td>${survived(x)}</td></tr>`).join('')}
      </tbody></table>
      <p class="muted small">${v.counted ? 'Crowns and podiums are saved to the Party Royale Hall of Fame.' : 'Play with 2 or more players to count toward the Hall of Fame.'} <a href="/leaderboard#royale" target="_blank">🏆 Hall of Fame</a></p></div>
  </div>`;
}
function bindFinal() {
  if ($('startBtn')) $('startBtn').onclick = () => Party.emit('host:start');
  TeamsUI.bind($('stage'), TeamsUI.socketSend(Party.socket));
  bindBots();
  document.querySelectorAll('#rySet [data-set]').forEach(b => b.onclick = () => Party.emit('ry:settings', { [b.dataset.set]: b.dataset.val }));
  document.querySelectorAll('#ryPlan [data-toggle]').forEach(b => b.onclick = () => Party.emit('ry:settings', { toggle: b.dataset.toggle }));
}

function onState(v, prev) {
  S = v;
  syncTeamTags(v);
  $('ryRound').textContent = v.phase === 'lobby' ? 'Lobby' : v.phase === 'final' ? 'Results' : `Round ${v.roundNo}/${v.plan.length}`;
  if (v.phase === 'lobby') {
    if (stageKey !== 'lobby') { stageKey = 'lobby'; $('stage').innerHTML = lobbyHTML(v); bindLobby(); }
    else {
      $('ryPlayers').innerHTML = chipsHTML(v); $('ryN').textContent = v.players.length; $('ryBots').innerHTML = botsHTML(v); $('ryPlan').innerHTML = planHTML(v);
      $('rySet').innerHTML = settingsHTML(v); $('ryLookBox').innerHTML = lookHTML(v);
      if (!(document.activeElement && document.activeElement.matches('.tm-name'))) $('ryTeams').innerHTML = squadsHTML(v);
      if ($('startBtn')) $('startBtn').disabled = v.players.filter(p => p.connected).length < 2;
      const need = document.querySelector('.ry-need'); if (need) need.classList.toggle('hidden', v.players.filter(p => p.connected).length >= 2);
      bindLobby();
    }
    return;
  }
  if (v.phase === 'final') {
    if (stageKey !== 'final:' + v.result.id) {
      stageKey = 'final:' + v.result.id;
      $('stage').innerHTML = finalHTML(v); bindFinal();
      if (announced !== v.result.id) {
        announced = v.result.id;
        const w = v.result.standings.filter(s => s.place === 1), tw = v.result.teams && v.result.teams.filter(t => t.place === 1);
        if (tw && v.result.winners.length) Party.announce({ small: 'Party Royale', title: v.result.points ? 'The top squad is' : 'The last squad standing is', name: tw.map(t => `${t.emoji} ${t.name}`).join(' & '), sub: w.map(s => s.name).join(', '), mine: v.me && v.result.winners.includes(v.me.id) });
        else Party.announce({ small: 'Party Royale', title: v.result.points ? 'The top scorer is' : 'The last one standing is', name: w.map(s => s.name).join(' & '), sub: 'Champion 👑', mine: v.me && v.result.winners.includes(v.me.id) });
      }
    } else { $('stage').innerHTML = finalHTML(v); bindFinal(); }
    return;
  }
  if (stageKey !== 'game') { stageKey = 'game'; $('stage').innerHTML = gameHTML(); bindGame(); W = H = 0; }
  setupRound(v);
  // phase cards
  const ov = $('ryOverlay');
  if (v.phase === 'intro') { ov.innerHTML = introHTML(v); ov.classList.remove('hidden'); }
  else if (v.phase === 'results' && v.round.result) { ov.innerHTML = resultsHTML(v); ov.classList.remove('hidden'); }
  else ov.classList.add('hidden');
  if (v.phase !== lastPhase) { lastPhase = v.phase; if (v.phase === 'results') { const res = v.round.result; if (v.me && res.q.includes(v.me.id)) sfx.q(); } }
  // you were knocked out / you qualified
  if (v.me && v.me.inRound && v.me.out && !me.wasOut) {
    me.wasOut = true; sfx.out(); shake = 10;
    flash = { key: 'out' + roundKey, until: performance.now() + 2600, html: '<div class="ry-flash no">ELIMINATED</div>' };
  }
  if (v.me && v.me.inRound && v.me.q && !me.wasQ && v.phase === 'play') {
    me.wasQ = true; sfx.q();
    flash = { key: 'q' + roundKey, until: performance.now() + 2400, html: '<div class="ry-flash yes">QUALIFIED!</div>' };
  }
  // feed
  $('ryFeed').innerHTML = v.feed.slice(-5).map(f => `<div class="ry-f ${f.kind}">${esc(f.text)}</div>`).join('');
}

function loop() {
  requestAnimationFrame(loop);
  const now = performance.now(), dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!S) return;
  if (stageKey === 'lobby') { drawPreviews(); return; }
  if (stageKey !== 'game' || !S.round || !lay) return;
  const st = Party.now();
  simulate(dt, st);
  send(st);
  const info = render(st);
  if (info) hud(st, info);
  // intro countdown text refresh
  if (S.phase === 'intro') { const b = document.querySelector('.ry-intro small.muted b'); if (b) b.textContent = Math.max(0, Math.ceil((S.deadline - st) / 1000)); }
}

document.addEventListener('keydown', e => {
  if (capture) {
    // choosing a new key in the Controls window
    e.preventDefault();
    if (e.code === 'Escape') { capture = null; openControls(); return; }
    const { a, i } = capture;
    if (e.code === 'Backspace' || e.code === 'Delete') binds[a][i] = null;
    else {
      for (const [x] of ACTIONS) binds[x] = binds[x].map(k => (k === e.code ? null : k)); // a key does one thing
      binds[a][i] = e.code;
    }
    saveBinds(); capture = null; openControls(); refreshHints();
    return;
  }
  if (e.target.closest && e.target.closest('input, textarea')) return;
  if ($('ryControls')) { if (e.code === 'Escape') closeControls(); return; }
  keys[e.code] = true;
  const act = actionOf(e.code);
  if (act) e.preventDefault();
  if (act === 'jump' && !e.repeat) jumpQ = true;
  if (act === 'dive' && !e.repeat) diveQ = true;
  const watching = S && S.phase === 'play' && (!S.me || !S.me.inRound || S.me.out);
  if (watching && (act === 'left' || act === 'right')) {
    const alive = beans(Party.now()).filter(x => !x.me);
    if (alive.length) { const i = alive.findIndex(x => x.tag === spect); spect = alive[(i + (act === 'right' ? 1 : -1) + alive.length) % alive.length].tag; }
  }
});
document.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

Party.kickHandler();
Party.boot({
  name: 'Party Royale', emblem: '👑', stage: () => $('stage'), onState,
  onEvent: {
    'ry:p': onPos,
    'ry:knock': list => {
      if (!S || !S.me) return;
      for (const k of list) if (k.id === S.me.id) { me.kx += k.vx; me.ky += k.vy; me.stunUntil = performance.now() + 220; shake = 8; sfx.hit(); }
    },
    'ry:tiles': list => { for (const [l, i, t] of list) if (tiles[l]) tiles[l][i] = t; },
    'ry:fx': list => {
      for (const f of list) {
        if (f.k === 'boom') { burst(f.x, f.y, '#ff9f1c', 30, 380, 7, 0.9); burst(f.x, f.y, '#3d405b', 16, 200, 9, 1.1); sfx.boom(); shake = 12; }
        else if (f.k === 'out') { const p = playerOf(f.id); burst(f.x, f.y, p ? p.color : '#fff', 16, 200, 5, 0.8); textPop(f.x, f.y - 40, '💨'); }
        else if (f.k === 'pass') { burst(f.x, f.y, '#ffd23f', 10, 160, 4, 0.5); Party.tone(700, 0.06, 'square', 0.04); }
        else if (f.k === 'glass') { burst(f.x, f.y, 'rgba(190,230,255,.9)', 26, 300, 5, 0.9); Party.tone(1400, 0.12, 'triangle', 0.06); Party.tone(900, 0.2, 'sawtooth', 0.03); if (S && S.me && f.id === S.me.id) shake = 10; }
        else if (f.k === 'hook') { hooks.push({ x: f.x, y: f.y, x2: f.x2, y2: f.y2, at: performance.now() }); if (f.hit) { Party.tone(220, 0.12, 'sawtooth', 0.05); burst(f.x2, f.y2, '#d9d2c3', 8, 120, 3, 0.4); } }
        else if (f.k === 'meteor') {
          craters.push({ x: f.x, y: f.y, r: f.r, at: Party.now() }); if (craters.length > 60) craters.shift();
          burst(f.x, f.y, '#ff9f1c', 22, 320, 7, 0.8); burst(f.x, f.y, '#5b3a2a', 12, 200, 8, 1);
          const d = Math.hypot(me.x - f.x, me.y - f.y); if (d < 500) { shake = Math.max(shake, 10 * (1 - d / 500)); Party.tone(70, 0.25, 'sawtooth', 0.05 * (1 - d / 500)); }
        }
        else if (f.k === 'coin') { burst(f.x, f.y - 8, '#ffd23f', 10, 140, 4, 0.5); if (S && S.me && f.id === S.me.id) { Party.tone(1320, 0.06, 'square', 0.04); setTimeout(() => Party.tone(1760, 0.08, 'square', 0.04), 60); } }
        else if (f.k === 'steal') { textPop(f.x, f.y - 50, '-🪙', '#ffd23f'); if (S && S.me && f.id === S.me.id) { shake = 6; sfx.hit(); } }
        else if (f.k === 'fall') { burst(f.x, f.y, '#8e9cff', 12, 160, 4, 0.6); textPop(f.x, f.y - 40, '💫'); if (S && S.me && f.id === S.me.id) { shake = 8; sfx.out(); } }
        else if (f.k === 'lock') { burst(f.x, f.y, '#7ad7ff', 12, 160, 4, 0.5); if (S && S.me && f.id === S.me.id) { Party.tone(880, 0.07, 'square', 0.05); setTimeout(() => Party.tone(1320, 0.09, 'square', 0.05), 70); } }
        else if (f.k === 'cure') { burst(f.x, f.y - 8, '#7dffb0', 12, 150, 4, 0.5); if (S && S.me && f.id === S.me.id) { Party.tone(990, 0.08, 'triangle', 0.05); setTimeout(() => Party.tone(1480, 0.1, 'triangle', 0.05), 80); } }
        else if (f.k === 'healed') { burst(f.x, f.y, '#ffffff', 18, 220, 5, 0.7); textPop(f.x, f.y - 50, '💉 CURED', '#7dffb0'); Party.tone(660, 0.12, 'triangle', 0.05); }
        else if (f.k === 'infect') { burst(f.x, f.y, '#8cff3a', 18, 220, 5, 0.7); textPop(f.x, f.y - 50, '🦠', '#8cff3a'); if (S && S.me && f.id === S.me.id) { shake = 8; sfx.hit(); } else Party.tone(180, 0.1, 'sawtooth', 0.04); }
        else if (f.k === 'drop') { burst(f.x, f.y, '#c9b8f0', 12, 150, 4, 0.6); if (S && S.me && f.id === S.me.id) { shake = 8; sfx.hit(); } }
      }
    },
  },
});
requestAnimationFrame(loop);
