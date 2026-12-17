// Better Together: the browser side. You move your own character with the shared physics (coop-shared.js)
// and report where you are; your partner, the crates, gates, floors and ink come from the server.
const { T, P } = CS;
const ROLE = CS.ROLES;
let S = null, stageKey = '', lv = null, lvIdx = null;
let me = null, myN = 0, dying = false, lastSent = 0;
let snaps = [], world = null, grownLocal = new Set();
const fx = { growAt: {}, pings: [], poofs: [], tether: null, banner: null, sparks: [] };
const keys = {};

// ---------------------------------------------------------------- your keys, saved in this browser
const ACTIONS = [['left', 'Move left'], ['right', 'Move right'], ['up', 'Climb up / jump'], ['down', 'Climb down'], ['jump', 'Jump'], ['power', 'Use your power'], ['ping', 'Ping your partner'], ['respawn', 'Back to the last flag']];
const DEFAULT_BINDS = { left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], jump: ['Space', 'KeyK'], power: ['KeyE', 'KeyJ'], ping: ['KeyQ', 'KeyL'], respawn: ['KeyR', null] };
const BIND_KEY = 'haste-coop-keys';
function loadBinds() {
  try {
    const b = JSON.parse(localStorage.getItem(BIND_KEY) || 'null');
    if (b && ACTIONS.every(([a]) => Array.isArray(b[a]) && b[a].length === 2)) return b;
  } catch { /* defaults */ }
  return JSON.parse(JSON.stringify(DEFAULT_BINDS));
}
let binds = loadBinds(), capture = null;
const saveBinds = () => { try { localStorage.setItem(BIND_KEY, JSON.stringify(binds)); } catch { /* private mode */ } };
const held = a => binds[a].some(k => k && keys[k]) || touch[a];
function keyName(code) {
  if (!code) return '—';
  const M = { Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', Enter: 'Enter', Tab: 'Tab' };
  if (M[code]) return M[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}
const K = a => keyName(binds[a][0]);
function openControls() {
  let m = $('coControls');
  if (!m) { m = document.createElement('div'); m.id = 'coControls'; m.className = 'ry-modal'; document.body.appendChild(m); m.addEventListener('click', e => { if (e.target === m) closeControls(); }); }
  m.innerHTML = `<div class="ry-modal-card glass"><h2>⌨️ Your keys</h2>
    <p class="muted small">Click a key, then press the new one. Backspace clears it, Esc cancels. Saved on this device only, so your partner keeps theirs.</p>
    <table class="ry-binds">${ACTIONS.map(([a, n]) => `<tr><td>${n}</td>${[0, 1].map(i => `<td><button type="button" class="ry-bind ${capture && capture.a === a && capture.i === i ? 'wait' : ''}" data-bind="${a}" data-slot="${i}">${capture && capture.a === a && capture.i === i ? 'Press a key…' : esc(keyName(binds[a][i]))}</button></td>`).join('')}</tr>`).join('')}</table>
    <p class="muted small">Quick messages: 1 Help! · 2 Wait! · 3 Go! · 4 Over here!</p>
    <div class="ry-modal-btns"><button type="button" class="btn" id="coBindReset">Reset to defaults</button><button type="button" class="btn primary" id="coBindDone">Done</button></div></div>`;
  m.querySelectorAll('[data-bind]').forEach(b => b.onclick = () => { capture = { a: b.dataset.bind, i: +b.dataset.slot }; openControls(); });
  $('coBindReset').onclick = () => { binds = JSON.parse(JSON.stringify(DEFAULT_BINDS)); saveBinds(); capture = null; openControls(); };
  $('coBindDone').onclick = closeControls;
}
function closeControls() { capture = null; const m = $('coControls'); if (m) m.remove(); refreshHints(); }
const keysLine = () => `${K('left')} ${K('right')} move · ${K('jump')} jump · ${K('up')} ${K('down')} climb · <b>${K('power')}</b> power · ${K('ping')} ping · ${K('respawn')} back to flag`;
function refreshHints() { document.querySelectorAll('.co-keys').forEach(e => { e.innerHTML = keysLine(); }); }

document.addEventListener('keydown', e => {
  if (capture) {
    e.preventDefault();
    if (e.code === 'Escape') capture = null;
    else {
      const code = e.code === 'Backspace' ? null : e.code;
      if (code) for (const [a] of ACTIONS) binds[a] = binds[a].map(k => (k === code ? null : k));
      binds[capture.a][capture.i] = code; saveBinds(); capture = null;
    }
    openControls(); return;
  }
  if (e.target.matches('input, textarea')) return;
  if (S && (S.phase === 'play' || S.phase === 'clear') && /^(Arrow|Space)/.test(e.code)) e.preventDefault();
  if (keys[e.code]) return;
  keys[e.code] = true;
  if (!S || S.phase !== 'play') return;
  const act = a => binds[a].includes(e.code);
  if (act('power')) usePower();
  if (act('ping')) Party.emit('co:ping', 'here');
  if (act('respawn')) Party.emit('co:respawn');
  const q = { Digit1: 'help', Digit2: 'wait', Digit3: 'go', Digit4: 'here' }[e.code];
  if (q) Party.emit('co:ping', q);
  if (act('jump')) pressedJump = true;
  if (act('up')) pressedUp = true;
});
document.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
let pressedJump = false, pressedUp = false;
const touch = {};
function usePower() { if (myRole()) { Party.emit('co:power'); sfx.power(); } }

// ---------------------------------------------------------------- sounds
const tone = (...a) => Party.tone(...a);
const sfx = {
  jump: () => tone(520, 0.07, 'triangle', 0.05),
  land: () => tone(160, 0.05, 'sine', 0.04),
  power: () => tone(700, 0.06, 'sine', 0.05),
  grow: () => [392, 523, 659, 784].forEach((f, i) => tone(f, 0.14, 'triangle', 0.07, i * 0.07)),
  bounce: () => { tone(300, 0.1, 'sine', 0.08); tone(900, 0.15, 'sine', 0.06, 0.05); },
  pull: () => { tone(220, 0.3, 'sawtooth', 0.04); tone(440, 0.25, 'sine', 0.05, 0.05); },
  die: () => { tone(300, 0.15, 'square', 0.05); tone(150, 0.3, 'square', 0.05, 0.1); },
  flag: () => [523, 784].forEach((f, i) => tone(f, 0.15, 'triangle', 0.08, i * 0.1)),
  clear: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.22, 'triangle', 0.09, i * 0.1)),
  ping: () => { tone(988, 0.08, 'sine', 0.07); tone(1319, 0.1, 'sine', 0.07, 0.08); },
  fizzle: () => tone(180, 0.08, 'sawtooth', 0.03),
  lift: () => tone(330, 0.08, 'triangle', 0.06),
  heart: v => { tone(58, 0.11, 'sine', 0.12 + v * 0.1); tone(52, 0.12, 'sine', 0.1 + v * 0.08, 0.16); },
  roar: () => { tone(90, 0.6, 'sawtooth', 0.07); tone(70, 0.7, 'sawtooth', 0.06, 0.1); },
  warn: () => tone(880, 0.05, 'square', 0.025),
  strike: () => { [196, 262, 392, 523].forEach((f, i) => tone(f, 0.18, 'square', 0.06, i * 0.05)); tone(60, 0.4, 'sawtooth', 0.08, 0.1); },
  powerup: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.09, 'square', 0.05, i * 0.06)),
  pop: () => { tone(900, 0.05, 'sine', 0.08); tone(300, 0.12, 'triangle', 0.06, 0.04); },
  victory: () => [392, 523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.25, 'triangle', 0.09, i * 0.09)),
};

// ---------------------------------------------------------------- state from the server
const myRole = () => (S && S.me ? S.me.role : null);
const fmtTime = ms => { const s = Math.max(0, ms) / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; };
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const starStr = n => '★'.repeat(n) + '☆'.repeat(3 - n);
const duoName = d => (d.names || []).map(esc).join(' &amp; ');
let viewKey = '';
function onState(v, prev) {
  S = v;
  const lvl = v.level != null ? `Level ${v.level + 1}/${v.levels.length} · ${v.levels[v.level].name}` : '';
  $('coLevel').textContent = v.roomPhase === 'play' ? (lvl || 'Race') : v.phase === 'final' ? 'Results' : 'Lobby';
  // a new level, or a different duo to watch
  const vk = v.level != null ? `${v.runNo}:${v.watching}:${v.level}` : '';
  if (vk && vk !== viewKey) { viewKey = vk; startLevel(v.level); }
  if (!vk) { viewKey = ''; lvIdx = null; lv = null; me = null; }
  for (const id of v.grown || []) grownLocal.add(id);
  const screen = v.roomPhase === 'play' ? 'game' : v.phase;
  const key = screen === 'game' ? 'game' : JSON.stringify([screen, v.players, v.seats, v.settings, v.isHost, v.result && v.result.id, v.badges && Object.keys(v.badges).length]);
  if (key !== stageKey) {
    stageKey = key;
    if (screen === 'game') buildGame(); else if (screen === 'lobby') renderLobby(); else renderFinal();
  }
  if (screen === 'game') updateHud();
  // your duo made it through the last door
  const myDuo = v.me && v.me.duo;
  if (myDuo != null && prev && prev.race && v.race) {
    const a = prev.race.find(r => r.k === myDuo), b = v.race.find(r => r.k === myDuo);
    if (a && b && !a.done && b.done) {
      sfx.clear();
      Party.announce({ small: 'Better Together', title: 'You made it out!', name: b.names.join(' & '), sub: `${fmtTime(b.total)} · ${b.stars} ★${v.race.length > 1 ? ` · ${ordinal(b.place)} so far` : ''}`, mine: true });
    }
  }
  if (prev && prev.roomPhase === 'play' && v.phase === 'final' && v.result) {
    const top = (v.result.duos || [])[0];
    if (top && top.cleared) Party.announce({ small: 'Better Together', title: v.result.duos.length > 1 ? 'Winners of the race' : (top.done ? 'Every level, every boss!' : 'Out of time'), name: top.names.join(' & '), sub: top.done ? `${fmtTime(top.total)} · ${top.stars} ★` : `${top.cleared} level${top.cleared === 1 ? '' : 's'} · ${top.stars} ★`, mine: v.me && v.me.duo === top.k });
  }
}
function startLevel(i) {
  lvIdx = i; lv = CS.parse(i);
  snaps = []; grownLocal = new Set(S.grown || []); fx.growAt = {}; fx.tether = null;
  world = CS.world(lv, { grown: [...grownLocal] });
  const r = myRole();
  if (r) { const s = CS.spawnPos(lv, r); me = CS.fresh(s.x, s.y); dying = false; }
  else me = null;
  cam = null;
  fx.banner = { title: `Level ${i + 1}: ${lv.name}`, sub: lv.sub, until: performance.now() + 3200 };
}
function onSnap(st) {
  snaps.push(st);
  if (snaps.length > 30) snaps.shift();
  if (lv) world = CS.world(lv, { open: st.o, broken: st.b, grown: [...grownLocal] });
}
function onEvents(list) {
  const mine = S && S.me ? S.me.id : null;
  for (const e of list) {
    if (e.k === 'spawn' && e.to === mine && lv) {
      me = CS.fresh(e.x, e.y); myN = e.n; dying = false;
      if (!e.quiet) fx.poofs.push({ x: e.x + P.W / 2, y: e.y + P.H / 2, at: performance.now(), color: '#fff3c4' });
    }
    if (e.k === 'yank') {
      if (e.to === mine && me) { const v = CS.yankVelocity(me, e.x, e.y); Object.assign(me, { vx: v.vx, vy: v.vy, fly: v.t }); }
      fx.tether = { until: performance.now() + 600 };
      sfx.pull();
    }
    if (e.k === 'die') { const p = posOf(e.role); if (p) fx.poofs.push({ x: p.x + P.W / 2, y: p.y + P.H / 2, at: performance.now(), color: '#b48cff' }); sfx.die(); }
    if (e.k === 'grow') { grownLocal.add(e.seed); fx.growAt[e.seed] = performance.now(); sfx.grow(); if (lv) world = CS.world(lv, { open: world.open, broken: [...world.broken], grown: [...grownLocal] }); }
    if (e.k === 'lift' || e.k === 'drop') sfx.lift();
    if (e.k === 'fizzle' && e.role === myRole()) { sfx.fizzle(); say(e.why === 'gate' ? 'A closed gate is in the way' : myRole() === 'fen' ? 'No seed close enough' : 'Nothing close enough to lift or pull'); }
    if (e.k === 'flag') { sfx.flag(); say('🚩 Checkpoint!'); }
    if (e.k === 'clear') { sfx.clear(); fx.banner = { title: '✨ Level cleared!', sub: `${starStr(e.stars || 1)}   ${fmtTime(e.ms)}`, until: performance.now() + 4500 }; }
    if (e.k === 'boss') {
      if (e.st === 'attack') { sfx.roar(); fx.shake = { at: performance.now(), amp: 6 }; }
      if (e.st === 'tired') say(lv && lv.boss && lv.boss.kind === 'leviathan' ? '💤 It\'s resting! Crate and both of you on the switches!' : '💤 He\'s worn out! Both of you on the switches!');
      if (e.st === 'down') { sfx.victory(); fx.banner = { title: `🏆 ${lv ? lv.boss.name : 'The boss'} is beaten!`, sub: 'The way out is open', until: performance.now() + 3500 }; }
    }
    if (e.k === 'powerup') {
      const sp = CS.POWERS[e.kind], it = lv && lv.items[e.item];
      if (it) fx.sparks.push({ x: (it.tx + 0.5) * T, y: (it.ty + 0.5) * T, at: performance.now(), color: '#ffe28a' });
      if (e.role === myRole()) { sfx.powerup(); say(`${sp.emoji} ${sp.name}! ${sp.does[0].toUpperCase() + sp.does.slice(1)}${sp.ms ? ` for ${sp.ms / 1000} seconds` : ''}.`); }
      else tone(784, 0.08, 'square', 0.03);
    }
    if (e.k === 'pop') { const p = posOf(e.role); if (p) fx.poofs.push({ x: p.x + P.W / 2, y: p.y + P.H / 2, at: performance.now(), color: '#9fe8ff' }); if (e.role === myRole()) say('🫧 Your bubble saved you!'); }
    if (e.k === 'bosshit') { sfx.strike(); fx.shake = { at: performance.now(), amp: 14 }; fx.strike = { at: performance.now() }; if (e.hp > 0) say(`💥 A hit! ${e.hp} more`); }
    if (e.k === 'ping') { fx.pings.push({ role: e.role, say: e.say, at: performance.now() }); sfx.ping(); }
  }
}
let sayT = null;
function say(text) { const el = $('coSay'); if (!el) return; el.textContent = text; el.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => el.classList.remove('on'), 1800); }

// ---------------------------------------------------------------- lobby
function roleCard(r) {
  const R = ROLE[r];
  return `<div class="co-role" style="--rc:${R.color}">
    <canvas class="co-portrait" data-role="${r}" width="120" height="120"></canvas>
    <div><h3>${R.emoji} ${R.name} <small>${R.power}</small></h3><p>${R.name} ${R.does}.</p></div></div>`;
}
// the duos: every seat is a button; take a free one, or swap with someone
function duosHTML() {
  const seats = S.seats.slice();
  if (seats.length < S.maxDuos) seats.push({ lumo: null, fen: null });
  const mySeat = S.me && S.me.seat;
  const seat = (k, r) => {
    const who = seats[k][r], p = who && S.players.find(x => x.id === who), mine = !!(who && who === S.me.id);
    const can = !mine && (!p || mySeat);
    return `<button type="button" class="co-seat ${mine ? 'mine' : ''} ${p ? 'taken' : ''}" style="--rc:${ROLE[r].color}" data-seat="${k}" data-r="${r}" ${can ? '' : 'disabled'} title="${p ? (mine ? 'You' : `Swap with ${esc(p.name)}`) : `Play as ${ROLE[r].name}`}">
      <span>${ROLE[r].emoji}</span><b>${p ? (mine ? 'You' : esc(p.name)) : 'Free'}</b><small>${ROLE[r].name}${p && !p.connected ? ' · away' : ''}</small></button>`;
  };
  return `<div class="co-duos">${seats.map((s, k) => `<div class="co-duo ${s.lumo && s.fen ? 'ready' : ''}"><span class="co-duo-n">Duo ${k + 1}</span>${seat(k, 'lumo')}${seat(k, 'fen')}</div>`).join('')}</div>`;
}
function watchersHTML() {
  const w = S.players.filter(p => p.role == null);
  return w.length ? `<p class="muted small">👀 Watching: ${w.map(p => esc(p.name)).join(', ')}</p>` : '';
}
function readyDuos() { return S.seats.filter(s => ['lumo', 'fen'].every(r => s[r] && (S.players.find(p => p.id === s[r]) || {}).connected)).length; }
function hostControls(again) {
  const n = readyDuos();
  return S.isHost ? `<div class="rc-again"><button class="btn primary shine" id="startBtn" ${n ? '' : 'disabled'}>${again ? '🔁 Race again' : '🤝 Start'}${n > 1 ? ` (${n} duos)` : ''}</button>${again ? ' <button class="btn" id="coLobbyBtn">Back to the lobby</button>' : ''}</div>
      ${n ? '' : '<p class="muted small">You need at least one full duo: a Lumo and a Fen. Send the invite link!</p>'}` : '<p class="muted">Waiting for the host…</p>';
}
function settingsHTML() {
  return `<h3>Start from</h3>
      <div class="seg rc-seg co-levels">${S.levels.map(l => `<button type="button" data-start="${l.i}" class="${S.settings.start === l.i ? 'on' : ''}" ${S.isHost ? '' : 'disabled'}>${l.i + 1}. ${l.boss ? '👹 ' : ''}${esc(l.name.replace('BOSS: ', ''))}</button>`).join('')}</div>
      <p class="muted small">${S.settings.start ? 'Practice: starting later still counts for level records and stars, but not for the fastest full runs.' : 'A run through all fifteen levels goes on the Hall of Fame with your time.'}</p>
      <h3>Time limit</h3>
      <div class="seg rc-seg">${S.limits.map(m => `<button type="button" data-limit="${m}" class="${S.settings.limit === m ? 'on' : ''}" ${S.isHost ? '' : 'disabled'}>${m ? m + ' min' : 'None'}</button>`).join('')}</div>
      <p class="muted small">With a limit, the race ends when time runs out: duos are ranked by levels cleared.</p>`;
}
function renderLobby() {
  $('stage').innerHTML = `<div class="co-lobby">
    <div class="glass co-lobby-main">
      <h2>🤝 Better Together</h2>
      <p class="muted">A co-op adventure for duos: neither of you can finish alone. Fifteen levels that get harder as you go, with a boss after every two, power-ups to grab, one door at the end of each, and you both have to walk through it. Up to 15 duos race at once, each in their own world, and see the others as ghosts.</p>
      <div class="co-roles">${roleCard('lumo')}${roleCard('fen')}</div>
      <h3>Duos</h3>
      ${duosHTML()}
      <div class="co-duo-tools">${S.me && S.me.seat ? '<button class="btn ghost small" data-watchme="1">👀 Just watch</button>' : '<span class="muted small">You\'re watching. Tap a free seat to play.</span>'}${S.isHost ? ' <button class="btn ghost small" id="coShuffle">🔀 Shuffle duos</button>' : ''}</div>
      ${watchersHTML()}
      <h3>How to play</h3>
      <ul class="rc-how">
        <li>Too tall to jump? Stand still and let your partner jump on your head.</li>
        <li><b>Lumo</b> picks up crates, puts them on switches or uses them as steps, and pulls Fen across gaps.</li>
        <li><b>Fen</b> grows seeds into vines to climb, bridges to cross and flowers that bounce you high.</li>
        <li>Gates open while their switches are pressed. Thorns, deep falls, the ink and the Gloom send you back to the last 🚩.</li>
        <li>Levels get harder as you go: floors crumble faster, gates shut sooner, and the Gloom chases you from the left. Every third level is a boss fight: dodge the red shadows, then strike together while the boss rests.</li>
        <li>Power-ups: ⭐ Starlight (nothing hurts you for 8 s, except falls and ink), 🪶 Feather (jump much higher), 👟 Swift Boots (run much faster) and 🫧 Bubble (saves you from one hit). Touch one to grab it; it comes back later.</li>
        <li>Each level gives up to 3 ★: one for clearing it, one for beating its par time, one for no falls.</li>
      </ul>
      <p class="co-keys small">${keysLine()}</p>
      <button class="btn" id="coKeysBtn" type="button">⌨️ Change my keys</button>
    </div>
    <div class="glass co-lobby-side">
      ${Party.inviteHTML()}
      <div class="qz-pcount"><b>${S.players.length}</b> / ${S.settings.maxPlayers} in the room</div>
      <div class="qz-chips">${S.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === S.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${p.role ? ` ${ROLE[p.role].emoji}${p.duo + 1}` : ' 👀'}${S.isHost && p.id !== S.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('')}</div>
      ${settingsHTML()}
      ${hostControls(false)}
    </div></div>`;
  bindLobby($('stage'));
  drawPortraits();
}
function bindLobby(root) {
  root.querySelectorAll('[data-seat]').forEach(b => b.onclick = () => Party.emit('co:role', { role: b.dataset.r, duo: +b.dataset.seat }));
  root.querySelectorAll('[data-watchme]').forEach(b => b.onclick = () => Party.emit('co:role', { role: 'watch' }));
  root.querySelectorAll('[data-start]').forEach(b => b.onclick = () => Party.emit('co:settings', { start: +b.dataset.start }));
  root.querySelectorAll('[data-limit]').forEach(b => b.onclick = () => Party.emit('co:settings', { limit: +b.dataset.limit }));
  const sh = $('coShuffle'); if (sh) sh.onclick = () => Party.emit('co:shuffle');
  const sb = $('startBtn'); if (sb) sb.onclick = () => Party.emit('host:start');
  const kb = $('coKeysBtn'); if (kb) kb.onclick = openControls;
  const lb = $('coLobbyBtn'); if (lb) lb.onclick = () => Party.emit('co:lobby');
}
function drawPortraits() {
  document.querySelectorAll('canvas.co-portrait').forEach(c => {
    const x = c.getContext('2d'); x.clearRect(0, 0, 120, 120);
    const g = x.createRadialGradient(60, 70, 5, 60, 70, 60); g.addColorStop(0, ROLE[c.dataset.role].color + '55'); g.addColorStop(1, '#0000');
    x.fillStyle = g; x.fillRect(0, 0, 120, 120);
    x.save(); x.translate(60 - 2.6 * P.W / 2, 64 - 2.6 * P.H / 2); x.scale(2.6, 2.6);
    drawHero(x, c.dataset.role, { x: 0, y: 0, f: 1, vx: 0, vy: 0, g: 1 }, performance.now() / 1000);
    x.restore();
  });
}

// ---------------------------------------------------------------- results
function renderFinal() {
  const r = S.result || {}, duos = r.duos || [], top = duos[0];
  const mine = duos.find(d => d.k === myDuoK(r));
  const badge = S.badges && S.me ? S.badges[S.me.id] : null;
  const raceRows = duos.map(d => `<tr class="${mine && d.k === mine.k ? 'me' : ''}"><td>${d.place <= 3 ? MEDAL[d.place - 1] : d.place}</td><td><b>${duoName(d)}</b></td><td>${d.cleared}/${S.levels.length}</td><td>${d.stars} ★</td><td>${d.done ? fmtTime(d.total) : d.quit ? 'left' : '—'}</td></tr>`).join('');
  const myRows = mine ? mine.times.map(t => `<tr><td>${t.level + 1}. ${esc(t.name)}</td><td>${fmtTime(t.ms)}</td><td class="co-stars">${starStr(t.stars)}</td><td>${t.deaths ? `${t.deaths} 💫` : '<span class="muted">none</span>'}</td></tr>`).join('') : '';
  $('stage').innerHTML = `<div class="co-final">
    <div class="qz-champ"><div class="crown">🤝</div><small>${duos.length > 1 ? 'Race winners' : top && top.done ? 'All fifteen levels' : 'Your run'}</small>
      <h2>${top ? duoName(top) : ''}</h2><span>${top ? (top.done ? fmtTime(top.total) : `${top.cleared} level${top.cleared === 1 ? '' : 's'}`) + ` · ${top.stars} ★` : ''}</span></div>
    ${duos.length > 1 ? `<div class="glass qz-results"><h3>🏁 The race</h3><table class="qz-table"><thead><tr><th></th><th>Duo</th><th>Levels</th><th>Stars</th><th>Time</th></tr></thead><tbody>${raceRows}</tbody></table></div>` : ''}
    ${mine ? `<div class="glass qz-results"><h3>Your levels</h3>${myRows ? `<table class="qz-table"><thead><tr><th>Level</th><th>Time</th><th>Stars</th><th>Falls</th></tr></thead><tbody>${myRows}</tbody></table>` : '<p class="muted">No levels cleared this time.</p>'}
      ${badge && S.counted !== false ? `<p class="co-title">Your title: <b style="color:${badge.color}">${esc(badge.title)}</b> · ${badge.stars} of ${S.levels.length * 3} ★ best${badge.promoted ? ' · <b>new title!</b>' : ''}</p>` : ''}
      <p class="muted small">★ clear · ★ under par · ★ no falls. Your best stars on each level add up to your title.</p></div>` : ''}
    <div class="glass qz-results"><h3>🏆 Fastest full runs</h3><div id="coHof" class="muted small">Loading…</div><a class="small" href="/leaderboard#coop" target="_blank">See the Hall of Fame: level records and top players</a></div>
    <div class="glass rc-host-set"><h3>Next race</h3>${duosHTML()}
      <div class="co-duo-tools">${S.me && S.me.seat ? '<button class="btn ghost small" data-watchme="1">👀 Just watch</button>' : ''}${S.isHost ? ' <button class="btn ghost small" id="coShuffle">🔀 Shuffle duos</button>' : ''}</div>
      ${hostControls(true)}</div>
  </div>`;
  bindLobby($('stage'));
  fetch('/api/leaderboard').then(x => x.json()).then(all => {
    const list = (all.coop || []).slice(0, 8), el = $('coHof');
    if (!el) return;
    el.innerHTML = list.length ? `<table class="qz-table"><tbody>${list.map(d => `<tr><td>${d.place <= 3 ? MEDAL[d.place - 1] : d.place}</td><td><b>${d.names.map(esc).join(' &amp; ')}</b></td><td>${fmtTime(d.time)}</td></tr>`).join('')}</tbody></table>` : 'No full runs yet. Clear all fifteen levels from level 1 to be the first!';
  }).catch(() => {});
}
// which duo I raced in
function myDuoK(r) {
  if (!S.me) return null;
  const st = (r.standings || []).find(s => s.pub === S.me.id);
  return st ? st.duo : null;
}

// ---------------------------------------------------------------- the game screen
let cv, cx2, cam = null, raf = 0;
function buildGame() {
  $('stage').innerHTML = `<div class="co-game" id="coGame">
    <canvas id="coCanvas"></canvas>
    <div class="co-hud"><div class="co-hud-l"><b id="coName"></b><span id="coTime"></span><span id="coLeft" class="co-left"></span><span id="coWatchLbl" class="co-watchlbl"></span></div>
      <div class="co-hud-r"><button class="btn ghost" id="coPing" title="Ping your partner">🔔</button><button class="btn ghost" id="coBack" title="Back to the last flag">↺</button><button class="btn ghost" id="coKeys" title="Change your keys">⌨️</button>${S.isHost ? '<button class="btn ghost" id="coLobbyBtn" title="End the race">⏹</button>' : ''}</div></div>
    <div class="co-race hidden" id="coRace"></div>
    <div class="co-say" id="coSay"></div>
    <div class="co-keys co-keyline small">${keysLine()}</div>
    <div class="co-touch" id="coTouch">
      <div class="co-pad-l"><button data-t="left">◀</button><button data-t="up">▲</button><button data-t="down">▼</button><button data-t="right">▶</button></div>
      <div class="co-pad-r"><button data-t="ping" class="sm">🔔</button><button data-t="power" class="pw">${myRole() ? ROLE[myRole()].emoji : '✨'}<small>${myRole() ? ROLE[myRole()].power : ''}</small></button><button data-t="jump" class="jp">⤒<small>Jump</small></button></div>
    </div></div>`;
  cv = $('coCanvas'); cx2 = cv.getContext('2d');
  $('coPing').onclick = () => Party.emit('co:ping', 'here');
  $('coBack').onclick = () => Party.emit('co:respawn');
  $('coKeys').onclick = openControls;
  const lb = $('coLobbyBtn'); if (lb) lb.onclick = () => { if (confirm('End the race now and show the results?')) Party.emit('co:lobby'); };
  // touch buttons
  $('coTouch').querySelectorAll('[data-t]').forEach(b => {
    const a = b.dataset.t;
    const down = e => {
      e.preventDefault(); b.classList.add('on');
      if (a === 'power') return usePower();
      if (a === 'ping') return Party.emit('co:ping', 'here');
      touch[a] = true; if (a === 'jump') pressedJump = true; if (a === 'up') pressedUp = true;
    };
    const up = e => { e.preventDefault(); b.classList.remove('on'); touch[a] = false; };
    b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
  });
  resize();
  cancelAnimationFrame(raf); last = performance.now(); acc = 0;
  raf = requestAnimationFrame(frame);
}
function resize() {
  if (!cv) return;
  const gm = $('coGame');
  if (gm) gm.style.height = Math.max(240, window.innerHeight - gm.getBoundingClientRect().top - window.scrollY) + 'px'; // the header is taller on phones
  const r = cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
}
window.addEventListener('resize', resize);
function updateHud() {
  const n = $('coName'); if (!n) return;
  n.textContent = lv ? lv.name : 'Finished!';
  const game = $('coGame'); if (game) game.classList.toggle('watching', !myRole());
  const rows = S.race || [], myK = S.me ? S.me.duo : null;
  const wl = $('coWatchLbl'), w = rows.find(r => r.k === S.watching);
  if (wl) wl.textContent = !S.own && w ? `👀 Watching duo ${w.k + 1}: ${w.names.join(' & ')}` : '';
  const rb = $('coRace');
  if (!rb) return;
  rb.classList.toggle('hidden', rows.length < 2 && S.own);
  const show = rows.slice(0, 5);
  if (myK != null && !show.some(r => r.k === myK)) { const m = rows.find(r => r.k === myK); if (m) show.push(m); }
  rb.innerHTML = `<b>🏁 Race${S.own ? '' : ' · tap to watch'}</b>` + show.map(r => `<div class="co-rrow ${r.k === myK ? 'me' : ''} ${r.k === S.watching ? 'on' : ''}" data-watch="${r.k}">
      <span>${r.place}</span><i>${esc(r.names.join(' & '))}</i><em>${r.done ? '✅ ' + fmtTime(r.total) : r.quit ? 'out' : `Lv ${r.cleared + 1}`}</em></div>`).join('')
    + (rows.length > show.length ? `<small>+${rows.length - show.length} more</small>` : '');
  rb.querySelectorAll('[data-watch]').forEach(e => e.onclick = () => { if (!S.own) Party.emit('co:watch', +e.dataset.watch); });
}

// ---------------------------------------------------------------- local physics, sending, camera
let last = 0, acc = 0;
function frame(now) {
  if (!cv || !cv.isConnected) return;
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (lv && me && S.phase === 'play' && myRole()) {
    acc += dt;
    while (acc >= 1 / 60) { simulate(1 / 60); acc -= 1 / 60; }
    if (now - lastSent > 50) { lastSent = now; Party.emit('co:pos', { x: me.x, y: me.y, vx: me.vx, vy: me.vy, f: me.face, c: me.climb, g: me.ground, n: myN }); }
  }
  draw(now);
  const t = $('coTime'); if (t && snaps.length && S.phase === 'play') t.textContent = '⏱ ' + fmtTime(snaps[snaps.length - 1].lt + (Party.now() - snaps[snaps.length - 1].t));
  const lt = $('coLeft'); if (lt) lt.textContent = S.endsAt ? `⌛ ${fmtTime(Math.max(0, S.endsAt - Party.now())).replace(/\.\d$/, '')} left` : '';
}
function partnerHead() {
  const o = myRole() === 'lumo' ? 'fen' : 'lumo', s = snaps[snaps.length - 1];
  const p = s && s.p[o];
  return p ? [{ x: p[0] - 2, y: p[1], w: P.W + 4 }] : [];
}
function crateBoxes() {
  const s = snaps[snaps.length - 1];
  return s ? s.c.filter(c => !c[2]).map(c => ({ x: c[0], y: c[1], w: T, h: T })) : [];
}
let popUntil = 0;
function myBuff() {
  const s = snaps[snaps.length - 1], b = s && s.pw && s.pw[myRole()];
  return b && (!b[1] || b[1] > Party.now()) ? { kind: b[0], until: b[1] } : null;
}
function simulate(dt) {
  if (dying) return;
  const buff = myBuff(), mod = buff ? CS.MODS[buff.kind] || {} : {};
  me.jumpMul = mod.jump || 1; me.runMul = mod.run || 1;
  // the jump key always jumps; up climbs on a vine and jumps anywhere else
  const vine = CS.onVine(world, me) || me.climb, up = held('up');
  const inp = { l: held('left'), r: held('right'), u: up, d: held('down'), j: held('jump') || (up && !vine), jp: pressedJump || (pressedUp && !vine) };
  pressedJump = pressedUp = false;
  const ev = CS.step(me, inp, world, dt, crateBoxes(), partnerHead());
  if (ev.jump) sfx.jump();
  if (ev.land) sfx.land();
  if (ev.bounce) { sfx.bounce(); fx.sparks.push({ x: me.x + P.W / 2, y: me.y + P.H, at: performance.now(), color: '#ff7ab6' }); }
  const sn = snaps.length ? snaps[snaps.length - 1] : null, ink = sn ? sn.ink : null;
  const extra = sn ? { gloom: sn.gl, hot: lv.boss ? CS.bossPlan(lv, sn.bs, Party.now()).hot : [] } : null;
  const hz = CS.hazard(me, world, ink, extra);
  const deadly = hz && (hz === 'fall' || hz === 'ink' || !((buff && buff.kind === 'star') || performance.now() < popUntil));
  if (deadly && hz !== 'fall' && hz !== 'ink' && buff && buff.kind === 'bubble') { popUntil = performance.now() + 1500; Party.emit('co:pop'); sfx.pop(); return; }
  if (deadly) { dying = true; Party.emit('co:die'); setTimeout(() => { dying = false; }, 2500); }
}

// partner and crates, smoothed between server updates
function lerpSnap() {
  if (!snaps.length) return null;
  const rt = Party.now() - 130;
  let a = snaps[0], b = snaps[snaps.length - 1];
  for (let i = snaps.length - 1; i > 0; i--) if (snaps[i - 1].t <= rt) { a = snaps[i - 1]; b = snaps[i]; break; }
  const k = b.t === a.t ? 1 : Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t)));
  const p = {};
  for (const r of ['lumo', 'fen']) {
    const pa = a.p[r], pb = b.p[r];
    if (!pb) continue;
    if (!pa || Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) > 200) { p[r] = pb; continue; }
    p[r] = [pa[0] + (pb[0] - pa[0]) * k, pa[1] + (pb[1] - pa[1]) * k, pb[2], pb[3], pb[4], pb[5], pb[6]];
  }
  const c = b.c.map((cb, i) => { const ca = a.c[i]; return ca && !cb[2] ? [ca[0] + (cb[0] - ca[0]) * k, ca[1] + (cb[1] - ca[1]) * k, cb[2]] : cb; });
  return { pw: b.pw || {}, it: b.it || [], p, c, ink: a.ink != null && b.ink != null ? a.ink + (b.ink - a.ink) * k : b.ink, gl: a.gl != null && b.gl != null ? a.gl + (b.gl - a.gl) * k : b.gl, bs: b.bs, w: b.w, s: b.s, gh: b.gh || [] };
}
function posOf(role) {
  if (role === myRole() && me) return { x: me.x, y: me.y };
  const s = snaps[snaps.length - 1], p = s && s.p[role];
  return p ? { x: p[0], y: p[1] } : null;
}

// ---------------------------------------------------------------- drawing
const PAL = [
  { sky: ['#ffe3b8', '#ffc3b0', '#a9c9ff'], hill: ['#f6c7a8', '#e8a99a'], rock: '#9a7b63', rock2: '#86684f', top: '#7fcf6d', top2: '#5fae52', plank: '#b98552' },
  { sky: ['#d9f6dc', '#9ad7b6', '#4f8f80'], hill: ['#8fcfa5', '#6fb38d'], rock: '#7a6a58', rock2: '#665747', top: '#6cc760', top2: '#4ea648', plank: '#a87447' },
  { sky: ['#3a2f6b', '#241c4a', '#120d2a'], hill: ['#2f2659', '#231d47'], rock: '#5a4f80', rock2: '#4a416c', top: '#8f7be0', top2: '#6f5cc4', plank: '#7d6a9e' },
  { sky: ['#ffe0a8', '#f4a861', '#b9573d'], hill: ['#e39a5e', '#c97a45'], rock: '#8a6a50', rock2: '#76583f', top: '#d9a03a', top2: '#b87f22', plank: '#a8703c' },
];
const GATE_C = { A: '#e9b44c', B: '#5fa8d3', C: '#ff7ab6', D: '#7bd35a' };
function rr(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function draw(now) {
  const W = cv.width, H = cv.height, x = cx2;
  if (!lv || !world) { x.fillStyle = '#120d0a'; x.fillRect(0, 0, W, H); return; }
  const pal = PAL[lv.theme || 0], L = lerpSnap() || { p: {}, c: lv.crates.map(c => [c.x, c.y, null]), ink: null, w: [], s: [] };
  // where everyone is
  const pos = {};
  for (const r of ['lumo', 'fen']) if (L.p[r]) pos[r] = { x: L.p[r][0], y: L.p[r][1], f: L.p[r][4], c: L.p[r][5], g: L.p[r][6], vx: L.p[r][2], vy: L.p[r][3] };
  if (me && myRole()) pos[myRole()] = { x: me.x, y: me.y, f: me.face, c: me.climb, g: me.ground, vx: me.vx, vy: me.vy, fly: me.fly };
  // camera: on you (or between the two of them when watching)
  let sc = Math.min(H / (11.5 * T), W / ((W < H ? 11 : 15) * T)); // portrait phones see fewer, bigger tiles
  if (lv.boss && W > H) sc = Math.max(sc * 0.45, Math.min(H / ((lv.h + 0.5) * T), W / (lv.w * T))); // the whole arena, boss and all
  const vw = W / sc, vh = H / sc;
  let fx_ = null;
  if (myRole() && pos[myRole()]) fx_ = { x: pos[myRole()].x + P.W / 2, y: pos[myRole()].y + P.H / 2 - 20 };
  else if (pos.lumo || pos.fen) { const ps = Object.values(pos); fx_ = { x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length }; }
  else fx_ = { x: lv.spawns.lumo.tx * T, y: lv.spawns.lumo.ty * T };
  const tx = Math.max(0, Math.min(lv.w * T - vw, fx_.x - vw / 2));
  // a level shorter than the screen sits in the middle, clear of the touch buttons
  const ty = lv.h * T <= vh ? (lv.h * T - vh) / 2 : Math.max(0, Math.min(lv.h * T - vh, fx_.y - vh * 0.55));
  if (!cam) cam = { x: tx, y: ty };
  cam.x += (tx - cam.x) * 0.15; cam.y += (ty - cam.y) * 0.15;
  if (lv.w * T < vw) cam.x = (lv.w * T - vw) / 2;
  // sky and paper hills
  const g = x.createLinearGradient(0, 0, 0, H); pal.sky.forEach((c, i) => g.addColorStop(i / (pal.sky.length - 1), c));
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (lv.theme === 2) { x.fillStyle = '#fff8'; for (let i = 0; i < 40; i++) { const sx = ((i * 137.5 - cam.x * 0.05) % W + W) % W, sy = (i * 61.3) % (H * 0.7); x.fillRect(sx, sy, 2, 2); } }
  for (const [k, par] of [[0, 0.2], [1, 0.4]]) {
    x.fillStyle = pal.hill[k]; x.beginPath(); x.moveTo(0, H);
    for (let px = 0; px <= W + 20; px += 20) x.lineTo(px, H * (0.62 + k * 0.1) + Math.sin((px / sc + cam.x * par) / (160 + k * 60)) * 40 * sc);
    x.lineTo(W, H); x.fill();
  }
  let shx = 0, shy = 0;
  if (fx.shake) { const k = 1 - (now - fx.shake.at) / 500; if (k > 0) { shx = (Math.random() - 0.5) * fx.shake.amp * k; shy = (Math.random() - 0.5) * fx.shake.amp * k; } else fx.shake = null; }
  x.save(); x.scale(sc, sc); x.translate(-Math.round(cam.x + shx), -Math.round(cam.y + shy));
  const c0 = Math.max(0, Math.floor(cam.x / T) - 1), c1 = Math.min(lv.w - 1, Math.ceil((cam.x + vw) / T) + 1);
  const r0 = Math.max(0, Math.floor(cam.y / T) - 1), r1 = Math.min(lv.h - 1, Math.ceil((cam.y + vh) / T) + 1);
  const t = now / 1000;
  // signs, flags and the door behind everything
  for (const s of lv.signs) { const X = s.tx * T, Y = s.ty * T; x.fillStyle = '#7a5532'; x.fillRect(X + 14, Y + 12, 4, 20); rr(x, X + 3, Y + 2, 26, 14, 3); x.fillStyle = '#c99a62'; x.fill(); x.fillStyle = '#5a3d22'; x.font = 'bold 10px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('?', X + 16, Y + 13); }
  lv.flags.forEach((f, k) => {
    const X = f.tx * T, Y = f.ty * T, on = (S.flags || []).includes(k);
    x.fillStyle = '#6b5a4a'; x.fillRect(X + 8, Y - 6, 3, T + 6);
    x.fillStyle = on ? '#ffd23f' : '#d5c7b5'; x.beginPath(); x.moveTo(X + 11, Y - 6); x.lineTo(X + 28 + Math.sin(t * 4) * 2, Y + 1); x.lineTo(X + 11, Y + 8); x.fill();
    if (on) { x.fillStyle = '#ffd23f44'; x.beginPath(); x.arc(X + 16, Y + 4, 18, 0, 7); x.fill(); }
  });
  if (lv.exits.length) {
    const xs = lv.exits.map(i => i % lv.w), ys = lv.exits.map(i => Math.floor(i / lv.w));
    const X = Math.min(...xs) * T, Y = Math.min(...ys) * T, w = (Math.max(...xs) + 1) * T - X, h = (Math.max(...ys) + 1) * T - Y;
    const gl = x.createRadialGradient(X + w / 2, Y + h / 2, 4, X + w / 2, Y + h / 2, w);
    gl.addColorStop(0, '#fff6c8'); gl.addColorStop(1, '#fff6c800'); x.fillStyle = gl; x.fillRect(X - w / 2, Y - h / 2, w * 2, h * 2);
    x.beginPath(); x.moveTo(X + 4, Y + h); x.lineTo(X + 4, Y + w / 2); x.arc(X + w / 2, Y + w / 2, w / 2 - 4, Math.PI, 0); x.lineTo(X + w - 4, Y + h); x.closePath();
    x.fillStyle = '#fff3b0'; x.fill(); x.lineWidth = 3; x.strokeStyle = '#c98b3a'; x.stroke();
    x.fillStyle = '#c98b3a'; x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText('✨', X + w / 2, Y + h / 2 + 6);
  }
  // grown vines (behind), tiles
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const i = r * lv.w + c, ch = lv.cells[i], X = c * T, Y = r * T;
    if (world.vine.has(i)) drawVine(x, X, Y, t, i);
    if (ch === '#') drawRock(x, X, Y, c, r, pal);
    else if (ch === '~') drawCrumble(x, X, Y, world.broken.has(i), L.w.includes(i), pal, t);
    else if (ch === '=') { rr(x, X, Y, T, 9, 3); x.fillStyle = pal.plank; x.fill(); x.fillStyle = '#0002'; x.fillRect(X, Y + 6, T, 3); }
    else if (ch === '^') drawThorns(x, X, Y);
    else if (ch >= 'A' && ch <= 'D') drawGate(x, X, Y, ch, !!world.open[ch]);
    if (world.bridge.has(i)) drawBridge(x, X, Y, i);
    if (world.bounce.has(i)) drawBloom(x, X, Y, t, i);
  }
  // switches
  for (const [gch, cells] of Object.entries(lv.plates)) for (const i of cells) {
    const X = (i % lv.w) * T, Y = Math.floor(i / lv.w) * T, down = L.s.includes(i);
    x.fillStyle = '#0003'; x.fillRect(X + 3, Y + T - 4, T - 6, 4);
    rr(x, X + 5, Y + T - (down ? 6 : 11), T - 10, down ? 5 : 9, 3); x.fillStyle = GATE_C[gch]; x.fill();
  }
  // power-ups waiting to be picked up
  for (const it of lv.items) {
    if ((L.it || []).includes(it.id)) continue;
    const X = (it.tx + 0.5) * T, Y = (it.ty + 0.5) * T + Math.sin(t * 3 + it.id) * 4;
    const gl = x.createRadialGradient(X, Y, 2, X, Y, 22); gl.addColorStop(0, '#fff6c8cc'); gl.addColorStop(1, '#fff6c800');
    x.fillStyle = gl; x.beginPath(); x.arc(X, Y, 22, 0, 7); x.fill();
    x.save(); x.translate(X, Y); x.rotate(Math.sin(t * 2 + it.id) * 0.2);
    rr(x, -12, -12, 24, 24, 7); x.fillStyle = '#fffaf0'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#e9b44c'; x.stroke();
    x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText(CS.POWERS[it.kind].emoji, 0, 6); x.restore();
  }
  // seeds not grown yet
  for (const s of lv.seeds) if (!grownLocal.has(s.id)) drawSeed(x, s, t);
  // crates
  L.c.forEach((c, k) => {
    let X = c[0], Y = c[1];
    if (c[2] && pos[c[2]]) { X = pos[c[2]].x + P.W / 2 - T / 2; Y = pos[c[2]].y - T - 2; }
    drawCrate(x, X, Y);
  });
  // the pull
  if (fx.tether && now < fx.tether.until && pos.lumo && pos.fen) {
    x.strokeStyle = '#ffd23f'; x.lineWidth = 3; x.setLineDash([6, 5]); x.lineDashOffset = -now / 20;
    x.beginPath(); x.moveTo(pos.lumo.x + P.W / 2, pos.lumo.y + 8); x.lineTo(pos.fen.x + P.W / 2, pos.fen.y + 10); x.stroke(); x.setLineDash([]);
  }
  // the other duos on this level, faintly
  for (const gh of L.gh || []) {
    const role = gh[2] ? 'fen' : 'lumo';
    x.save(); x.globalAlpha = 0.25; x.translate(gh[0], gh[1]); drawHero(x, role, { f: gh[3], vx: 0, vy: 0, g: 1 }, t); x.restore();
    x.globalAlpha = 0.5; x.font = 'bold 9px Inter, sans-serif'; x.textAlign = 'center'; x.fillStyle = '#fff'; x.fillText(String(gh[4] + 1), gh[0] + P.W / 2, gh[1] - 4); x.globalAlpha = 1;
  }
  // characters
  for (const r of ['fen', 'lumo']) if (pos[r]) {
    const bf = L.pw && L.pw[r] && (!L.pw[r][1] || L.pw[r][1] > Party.now()) ? L.pw[r][0] : null;
    x.save(); x.translate(pos[r].x, pos[r].y);
    if (bf === 'swift' && Math.abs(pos[r].vx || 0) > 60) { x.strokeStyle = '#ffffffaa'; x.lineWidth = 2; for (let k = 0; k < 3; k++) { const yy = 8 + k * 7, d = -(pos[r].vx > 0 ? 1 : -1); x.beginPath(); x.moveTo(P.W / 2 + d * 14, yy); x.lineTo(P.W / 2 + d * (26 + k * 4), yy); x.stroke(); } }
    if (bf === 'feather') { x.fillStyle = '#ffffffdd'; for (const d of [-1, 1]) { x.beginPath(); x.ellipse(P.W / 2 + d * 13, 10 + Math.sin(t * 12) * 2, 9, 4, d * 0.5, 0, 7); x.fill(); } }
    if (bf === 'star') { x.shadowColor = `hsl(${(t * 400) % 360},100%,60%)`; x.shadowBlur = 18; }
    drawHero(x, r, pos[r], t); x.shadowBlur = 0;
    if (bf === 'star') { x.fillStyle = `hsla(${(t * 400) % 360},100%,70%,0.35)`; x.beginPath(); x.arc(P.W / 2, P.H / 2, 22, 0, 7); x.fill(); }
    if (bf === 'bubble') { x.strokeStyle = '#9fe8ffcc'; x.lineWidth = 2; x.fillStyle = '#9fe8ff22'; x.beginPath(); x.arc(P.W / 2, P.H / 2, 22 + Math.sin(t * 4), 0, 7); x.fill(); x.stroke(); x.fillStyle = '#ffffffaa'; x.beginPath(); x.arc(P.W / 2 - 8, P.H / 2 - 10, 4, 0, 7); x.fill(); }
    x.restore();
    const name = (S.players.find(p => p.id === S.roles[r]) || {}).name || ROLE[r].name;
    x.font = 'bold 10px Inter, sans-serif'; x.textAlign = 'center';
    const label = r === myRole() ? 'You' : name;
    const lw = x.measureText(label).width + 10;
    rr(x, pos[r].x + P.W / 2 - lw / 2, pos[r].y - 22, lw, 13, 6); x.fillStyle = '#0008'; x.fill();
    x.fillStyle = ROLE[r].color; x.fillText(label, pos[r].x + P.W / 2, pos[r].y - 12);
  }
  // what your power would do here
  const mr = myRole();
  if (mr && me && S.phase === 'play') hint(x, mr, L);
  // pings and poofs
  fx.pings = fx.pings.filter(p => now - p.at < 2600);
  for (const p of fx.pings) {
    const q = pos[p.role]; if (!q) continue;
    const a = Math.min(1, (2600 - (now - p.at)) / 400), txt = p.say || '❗';
    x.globalAlpha = a; x.font = 'bold 12px Inter, sans-serif'; const w = x.measureText(txt).width + 14;
    rr(x, q.x + P.W / 2 - w / 2, q.y - 46, w, 20, 8); x.fillStyle = '#fff'; x.fill();
    x.fillStyle = '#222'; x.textAlign = 'center'; x.fillText(txt, q.x + P.W / 2, q.y - 32); x.globalAlpha = 1;
  }
  fx.poofs = fx.poofs.filter(p => now - p.at < 600);
  for (const p of fx.poofs) { const k = (now - p.at) / 600; x.globalAlpha = 1 - k; x.fillStyle = p.color; for (let i = 0; i < 8; i++) { const a = i / 8 * 6.28; x.beginPath(); x.arc(p.x + Math.cos(a) * 30 * k, p.y + Math.sin(a) * 30 * k, 5 * (1 - k) + 1, 0, 7); x.fill(); } x.globalAlpha = 1; }
  fx.sparks = fx.sparks.filter(p => now - p.at < 500);
  for (const p of fx.sparks) { const k = (now - p.at) / 500; x.globalAlpha = 1 - k; x.fillStyle = p.color; for (let i = 0; i < 6; i++) { x.beginPath(); x.arc(p.x + (i - 2.5) * 8 * k * 2, p.y - 20 * k, 3, 0, 7); x.fill(); } x.globalAlpha = 1; }
  // the boss and its attacks
  if (lv.boss) drawBoss(x, L, now, t, vw, vh);
  // the Gloom
  if (L.gl != null && L.gl > cam.x - 40) {
    const G = L.gl;
    const gg = x.createLinearGradient(G - 120, 0, G + 10, 0); gg.addColorStop(0, '#05010cff'); gg.addColorStop(0.75, '#140a2aee'); gg.addColorStop(1, '#2a124a00');
    x.fillStyle = gg; x.beginPath(); x.moveTo(cam.x - 20, cam.y - 20);
    for (let py = cam.y - 20; py <= cam.y + vh + 20; py += 14) x.lineTo(G + Math.sin(py / 22 + t * 4) * 8 + Math.sin(py / 9 - t * 7) * 3, py);
    x.lineTo(cam.x - 20, cam.y + vh + 20); x.fill();
    x.fillStyle = '#ff4f6d';
    for (let k = 0; k < 4; k++) { const ey = cam.y + vh * (0.2 + k * 0.2) + Math.sin(t * 2 + k) * 10, ex = G - 30 - (k % 2) * 25; if (Math.sin(t * 1.3 + k * 2) > -0.6) { x.beginPath(); x.ellipse(ex - 6, ey, 4, 2.5, 0, 0, 7); x.ellipse(ex + 6, ey, 4, 2.5, 0, 0, 7); x.fill(); } }
  }
  // the ink
  if (L.ink != null) {
    const Y = L.ink;
    const ig = x.createLinearGradient(0, Y - 10, 0, Y + 200); ig.addColorStop(0, '#b06cff'); ig.addColorStop(0.08, '#3b1d6b'); ig.addColorStop(1, '#14082a');
    x.fillStyle = ig; x.beginPath(); x.moveTo(cam.x - 10, cam.y + vh + 10);
    for (let px = cam.x - 10; px <= cam.x + vw + 20; px += 16) x.lineTo(px, Y + Math.sin(px / 30 + t * 3) * 4);
    x.lineTo(cam.x + vw + 20, cam.y + vh + 10); x.fill();
  }
  x.restore();
  drawStress(x, W, H, L, now, sc);
  const mb = myRole() && myBuff();
  if (mb) {
    const sp = CS.POWERS[mb.kind], d = Math.min(2, window.devicePixelRatio || 1);
    const txt = `${sp.emoji} ${sp.name}${mb.until ? ` ${Math.ceil((mb.until - Party.now()) / 1000)}s` : ''}`;
    x.font = `bold ${13 * d}px Inter, sans-serif`; const tw = x.measureText(txt).width + 20 * d;
    rr(x, (W - tw) / 2, H - 70 * d, tw, 24 * d, 12 * d); x.fillStyle = mb.until && mb.until - Party.now() < 2500 && Math.floor(now / 150) % 2 ? '#e0503dcc' : '#000b'; x.fill();
    x.fillStyle = '#ffe28a'; x.textAlign = 'center'; x.fillText(txt, W / 2, H - 53 * d);
  }
  if (lv.boss && L.bs) drawBossBar(x, W, H, L.bs);
  // partner off screen
  const other = mr === 'lumo' ? 'fen' : mr === 'fen' ? 'lumo' : null;
  if (other && pos[other]) {
    const sx = (pos[other].x + P.W / 2 - cam.x) * sc, sy = (pos[other].y + P.H / 2 - cam.y) * sc;
    if (sx < 0 || sx > W || sy < 0 || sy > H) {
      const ax = Math.max(28, Math.min(W - 28, sx)), ay = Math.max(70, Math.min(H - 28, sy));
      x.fillStyle = '#000a'; x.beginPath(); x.arc(ax, ay, 22, 0, 7); x.fill();
      x.font = '22px sans-serif'; x.textAlign = 'center'; x.fillText(ROLE[other].emoji, ax, ay + 8);
    }
  }
  // level banner
  if (fx.banner && now < fx.banner.until) {
    const a = Math.min(1, (fx.banner.until - now) / 500);
    x.globalAlpha = a; x.fillStyle = '#000a'; x.fillRect(0, H * 0.3, W, H * 0.22);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = `bold ${Math.round(H * 0.06)}px Cinzel, serif`; x.fillText(fx.banner.title, W / 2, H * 0.4);
    x.font = `${Math.round(H * 0.03)}px Inter, sans-serif`; x.fillStyle = '#ffe9b0'; x.fillText(fx.banner.sub || '', W / 2, H * 0.47); x.globalAlpha = 1;
  }
}
// ---- bosses
function bossDen() {
  const g = lv.gates.D || [], gx = Math.max(...g.map(i => i % lv.w)), B = lv.boss;
  return { x0: (gx + 1) * T, x1: (lv.w - 1) * T, top: 2 * T, floor: B.floor * T };
}
function drawBoss(x, L, now, t, vw, vh) {
  const B = lv.boss, bs = L.bs || { st: 'intro', hp: B.hp, max: B.hp, t0: 0, ph: 0, seed: 1 };
  const plan = CS.bossPlan(lv, bs, Party.now()), d = bossDen();
  const cx = (d.x0 + d.x1) / 2, age = Party.now() - bs.t0;
  // warnings: red shadows, pulsing faster as they're about to land
  for (const r of plan.warn) {
    const p = 0.25 + 0.2 * Math.sin(now / 70);
    x.fillStyle = `rgba(255,40,60,${p * (r.kind === 'spike' ? 1 : 0.6)})`;
    if (r.kind === 'spike') x.fillRect(r.x, r.y - 6, r.w, r.h + 6);
    else { x.fillRect(r.x, r.y, r.w, r.h); x.fillStyle = '#ff3c50'; x.font = 'bold 16px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('⚠', r.x + r.w / 2, r.y + r.h - 8); }
  }
  for (const r of plan.hot) {
    if (r.kind === 'spike') {
      x.fillStyle = '#5a8a3a';
      for (let k = 0; k < r.w; k += 10) { x.beginPath(); x.moveTo(r.x + k, r.y + r.h); x.lineTo(r.x + k + 5, r.y - 8); x.lineTo(r.x + k + 10, r.y + r.h); x.fill(); }
      x.fillStyle = '#c8e68a'; for (let k = 0; k < r.w; k += 10) x.fillRect(r.x + k + 4, r.y - 8, 2, 4);
    } else if (r.kind === 'rock') {
      x.fillStyle = '#00000033'; x.fillRect(r.x, r.y, r.w, r.h);
      for (let k = 0; k < 3; k++) { const yy = r.y + ((now / 2 + k * 90) % r.h); x.fillStyle = '#8a7a6a'; x.beginPath(); x.arc(r.x + r.w / 2 + (k - 1) * 10, yy, 14 - k * 2, 0, 7); x.fill(); x.fillStyle = '#6a5a4a'; x.beginPath(); x.arc(r.x + r.w / 2 + (k - 1) * 10 + 4, yy + 4, 5, 0, 7); x.fill(); }
    } else if (r.kind === 'claw') {
      const g = x.createLinearGradient(r.x, 0, r.x + r.w, 0); g.addColorStop(0, '#7a2a10'); g.addColorStop(0.5, '#ff7a3c'); g.addColorStop(1, '#7a2a10');
      x.fillStyle = g; x.fillRect(r.x + 8, r.y, r.w - 16, r.h);
      x.fillStyle = '#ffb27a'; x.beginPath(); x.moveTo(r.x, r.y + r.h); x.lineTo(r.x + r.w / 2, r.y + r.h - 30); x.lineTo(r.x + r.w, r.y + r.h); x.fill();
    } else if (r.kind === 'shadow') {
      const g = x.createLinearGradient(r.x, 0, r.x + r.w, 0); g.addColorStop(0, '#05010c00'); g.addColorStop(0.5, '#140a2aee'); g.addColorStop(1, '#05010c00');
      x.fillStyle = g; x.fillRect(r.x, r.y, r.w, r.h);
      x.fillStyle = '#ff4f6d'; for (let k = 0; k < 3; k++) { const yy = r.y + ((now / 4 + k * 120) % r.h); x.beginPath(); x.ellipse(r.x + r.w / 2 - 5, yy, 3, 2, 0, 0, 7); x.ellipse(r.x + r.w / 2 + 5, yy, 3, 2, 0, 0, 7); x.fill(); }
    } else if (r.kind === 'lash') {
      const g = x.createLinearGradient(r.x, 0, r.x + r.w, 0); g.addColorStop(0, '#2e4a1e'); g.addColorStop(0.5, '#6aa040'); g.addColorStop(1, '#2e4a1e');
      x.fillStyle = g; x.fillRect(r.x + 6, r.y, r.w - 12, r.h);
      x.fillStyle = '#c8e68a'; for (let y = r.y + 10; y < r.y + r.h; y += 18) { x.beginPath(); x.moveTo(r.x + 6, y); x.lineTo(r.x - 2, y + 5); x.lineTo(r.x + 6, y + 9); x.fill(); x.beginPath(); x.moveTo(r.x + r.w - 6, y + 8); x.lineTo(r.x + r.w + 2, y + 13); x.lineTo(r.x + r.w - 6, y + 17); x.fill(); }
    } else {
      const g = x.createLinearGradient(r.x, 0, r.x + r.w, 0); g.addColorStop(0, '#3b1d6b00'); g.addColorStop(0.3, '#6a3bc0'); g.addColorStop(0.5, '#b88cff'); g.addColorStop(0.7, '#6a3bc0'); g.addColorStop(1, '#3b1d6b00');
      x.fillStyle = g; x.fillRect(r.x, r.y, r.w, r.h);
      x.fillStyle = '#d9c2ff'; for (let k = 0; k < 6; k++) { const yy = r.y + ((now / 3 + k * 70) % r.h); x.beginPath(); x.arc(r.x + r.w / 2 + Math.sin(k + now / 90) * 8, yy, 5, 0, 7); x.fill(); }
    }
  }
  // the tide is coming
  if (plan.tideWarn != null) {
    x.strokeStyle = `rgba(190,140,255,${0.5 + 0.4 * Math.sin(now / 90)})`; x.lineWidth = 3; x.setLineDash([12, 8]); x.lineDashOffset = -now / 30;
    x.beginPath(); x.moveTo(cam.x, plan.tideWarn); x.lineTo(cam.x + vw, plan.tideWarn); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#e8d8ff'; x.font = 'bold 14px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('⚠ THE TIDE IS COMING: GET HIGH! ⚠', cam.x + vw / 2, plan.tideWarn - 10);
  }
  // the strike: beams from the switches to the boss
  if (fx.strike && now - fx.strike.at < 700) {
    const k = 1 - (now - fx.strike.at) / 700;
    x.strokeStyle = `rgba(255,230,120,${k})`; x.lineWidth = 6 * k + 2;
    for (const i of lv.plates.A || []) { const px = (i % lv.w + 0.5) * T, py = Math.floor(i / lv.w) * T + T; x.beginPath(); x.moveTo(px, py); x.lineTo(cx, d.floor - 3 * T); x.stroke(); }
  }
  // the boss itself
  if (bs.st === 'down') { const k = Math.min(1, age / 1500); x.globalAlpha = 1 - k; }
  const hurt = bs.st === 'hurt' && Math.floor(now / 80) % 2 === 0, tired = bs.st === 'tired';
  x.save(); x.translate(cx, d.floor);
  if (B.kind === 'bramble') {
    const sway = tired ? 0 : Math.sin(t * 2) * 4, slump = tired ? 18 : 0, size = 1 + (bs.max - bs.hp) * 0.04;
    x.scale(size, size);
    x.fillStyle = hurt ? '#fff' : '#2f5a22';
    for (let k = 0; k < 9; k++) { const a = -Math.PI / 2 + (k - 4) * 0.33; x.beginPath(); x.ellipse(Math.cos(a) * 52 + sway, -100 + slump + Math.sin(a) * 52, 40, 30, a, 0, 7); x.fill(); }
    x.fillStyle = hurt ? '#fff' : '#3f7a2c'; x.beginPath(); x.ellipse(sway, -90 + slump, 66, 80, 0, 0, 7); x.fill();
    x.fillStyle = '#c8e68a'; for (let k = 0; k < 14; k++) { const a = k / 14 * 6.28; const px = Math.cos(a) * 70 + sway, py = -90 + slump + Math.sin(a) * 84; x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * 14, py + Math.sin(a) * 14); x.lineTo(px + Math.cos(a + 0.3) * 4, py + Math.sin(a + 0.3) * 4); x.fill(); }
    // crown
    x.fillStyle = '#ffd23f'; x.beginPath(); x.moveTo(-30 + sway, -160 + slump); for (let k = 0; k < 5; k++) { x.lineTo(-30 + k * 15 + 7 + sway, -186 + slump); x.lineTo(-30 + (k + 1) * 15 + sway, -160 + slump); } x.fill();
    // eyes, and the heart that glows when he's worn out
    x.fillStyle = tired ? '#ffe28a' : '#ff3c3c';
    for (const s of [-1, 1]) { x.beginPath(); x.ellipse(s * 22 + sway, -110 + slump, 9, tired ? 3 : 7, 0, 0, 7); x.fill(); }
    if (tired) { const p = 0.6 + 0.4 * Math.sin(now / 120); x.fillStyle = `rgba(255,120,170,${p})`; x.beginPath(); x.arc(sway, -60 + slump, 16, 0, 7); x.fill(); x.fillStyle = '#fff'; x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText('💤', 50, -150); }
  } else if (B.kind === 'golem') {
    const bob = tired ? 20 : Math.sin(t * 3) * 3;
    x.fillStyle = hurt ? '#fff' : '#8a7a6a';
    x.beginPath(); x.ellipse(0, -60 + bob, 60, 58, 0, 0, 7); x.fill();
    x.beginPath(); x.ellipse(0, -132 + bob * 1.2, 38, 32, 0, 0, 7); x.fill();
    x.fillStyle = hurt ? '#fff' : '#6a5a4a';
    for (const [px, py, pr] of [[-30, -70, 10], [24, -40, 12], [10, -90, 7], [-18, -30, 8]]) { x.beginPath(); x.arc(px, py + bob, pr, 0, 7); x.fill(); }
    for (const sd of [-1, 1]) { x.beginPath(); x.ellipse(sd * 70, -50 + bob + (tired ? 20 : Math.sin(t * 3 + sd) * 8), 18, 26, 0, 0, 7); x.fill(); }
    x.fillStyle = tired ? '#ffe28a' : '#ffa53c';
    for (const sd of [-1, 1]) { x.beginPath(); x.ellipse(sd * 14, -136 + bob * 1.2, 7, tired ? 2 : 6, 0, 0, 7); x.fill(); }
    x.fillStyle = '#7bd35a'; x.beginPath(); x.ellipse(-6, -166 + bob, 10, 5, -0.4, 0, 7); x.fill();
    if (tired) { x.fillStyle = '#fff'; x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText('💤', 46, -160); }
  } else if (B.kind === 'crab') {
    const snap = tired ? 0 : Math.sin(t * 6) * 0.4;
    x.fillStyle = hurt ? '#fff' : '#d9622b';
    x.beginPath(); x.ellipse(0, -50, 78, 44, 0, Math.PI, 0); x.fill(); x.fillRect(-78, -50, 156, 16);
    x.strokeStyle = hurt ? '#fff' : '#b84a1c'; x.lineWidth = 6;
    for (let k = 0; k < 3; k++) for (const sd of [-1, 1]) { x.beginPath(); x.moveTo(sd * (40 + k * 14), -36); x.lineTo(sd * (60 + k * 16), -14); x.lineTo(sd * (66 + k * 16), 0); x.stroke(); }
    for (const sd of [-1, 1]) {
      x.save(); x.translate(sd * 86, -96); x.rotate(sd * (0.3 + snap));
      x.fillStyle = hurt ? '#fff' : '#ff7a3c'; x.beginPath(); x.ellipse(0, 0, 26, 18, 0, 0, 7); x.fill();
      x.fillStyle = '#7a2a10'; x.beginPath(); x.moveTo(-4, -2); x.lineTo(26, -10 - snap * 20); x.lineTo(18, 2); x.fill(); x.restore();
    }
    x.strokeStyle = '#7a2a10'; x.lineWidth = 3; for (const sd of [-1, 1]) { x.beginPath(); x.moveTo(sd * 16, -90); x.lineTo(sd * 20, -112); x.stroke(); }
    x.fillStyle = tired ? '#ffe28a' : '#fff'; for (const sd of [-1, 1]) { x.beginPath(); x.arc(sd * 20, -116, 8, 0, 7); x.fill(); }
    x.fillStyle = '#111'; if (!tired) for (const sd of [-1, 1]) { x.beginPath(); x.arc(sd * 20, -116, 4, 0, 7); x.fill(); }
    if (tired) { x.fillStyle = '#fff'; x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText('💤', 60, -140); }
  } else if (B.kind === 'wraith') {
    const fl = Math.sin(t * 2) * 8, a0 = x.globalAlpha;
    x.globalAlpha = a0 * (tired ? 0.45 : 1);
    const g = x.createLinearGradient(0, -220, 0, 0); g.addColorStop(0, hurt ? '#fff' : '#7a5ab8'); g.addColorStop(0.6, '#4a2a7acc'); g.addColorStop(1, '#2a1a4a00');
    x.fillStyle = g; x.beginPath(); x.moveTo(-70, -10 + fl);
    for (let k = 0; k <= 6; k++) x.lineTo(-70 + k * 23, -10 + fl + (k % 2 ? -14 : 0) + Math.sin(t * 5 + k) * 6);
    x.bezierCurveTo(70, -120 + fl, 50, -210 + fl, 0, -214 + fl); x.bezierCurveTo(-50, -210 + fl, -70, -120 + fl, -70, -10 + fl); x.fill();
    x.fillStyle = '#05010c'; x.beginPath(); x.ellipse(0, -160 + fl, 34, 30, 0, 0, 7); x.fill();
    x.fillStyle = tired ? '#ffe28a' : '#ff4f6d'; for (const sd of [-1, 1]) { x.beginPath(); x.ellipse(sd * 12, -162 + fl, 6, tired ? 2 : 4, 0, 0, 7); x.fill(); }
    x.globalAlpha = a0;
    if (tired) { x.fillStyle = '#fff'; x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText('💤', 50, -200); }
  } else {
    // the Leviathan rises out of its pool
    const rise = tired ? 30 : 0, sway = Math.sin(t * 1.5) * 10;
    x.fillStyle = '#14082a'; x.fillRect(-(d.x1 - d.x0) / 2, -12, d.x1 - d.x0, 40);
    x.strokeStyle = hurt ? '#fff' : '#4a2a8a'; x.lineWidth = 46; x.lineCap = 'round';
    x.beginPath(); x.moveTo(-20, 0); x.bezierCurveTo(-60, -80 + rise, 40 + sway, -120 + rise, sway, -190 + rise); x.stroke();
    x.strokeStyle = hurt ? '#fff' : '#6a3bc0'; x.lineWidth = 18; x.stroke(); x.lineCap = 'butt';
    x.fillStyle = hurt ? '#fff' : '#4a2a8a'; x.beginPath(); x.ellipse(sway, -200 + rise, 42, 30, tired ? 0.5 : -0.2, 0, 7); x.fill();
    x.fillStyle = tired ? '#ffe28a' : '#ff5af0'; x.beginPath(); x.ellipse(sway + 14, -208 + rise, 9, tired ? 2 : 7, 0, 0, 7); x.fill();
    x.fillStyle = '#d9c2ff'; for (let k = 0; k < 4; k++) { x.beginPath(); x.moveTo(sway - 30 + k * 14, -180 + rise); x.lineTo(sway - 24 + k * 14, -168 + rise); x.lineTo(sway - 18 + k * 14, -180 + rise); x.fill(); }
    if (tired) { x.fillStyle = '#fff'; x.font = '16px sans-serif'; x.textAlign = 'center'; x.fillText('💤', sway + 50, -240 + rise); }
  }
  x.restore(); x.globalAlpha = 1;
}
function drawBossBar(x, W, H, bs) {
  const B = lv.boss, w = Math.min(420, W * 0.6), X = (W - w) / 2, Y = Math.max(54, H * 0.09);
  const d = Math.min(2, window.devicePixelRatio || 1);
  x.fillStyle = '#000b'; rr(x, X - 10, Y - 24 * d, w + 20, 36 * d + 8, 10); x.fill();
  x.fillStyle = '#ffe9b0'; x.font = `bold ${13 * d}px Cinzel, serif`; x.textAlign = 'center';
  const st = bs.st === 'tired' ? '  💤 strike now!' : bs.st === 'down' ? '  🏆 beaten!' : bs.st === 'intro' ? '  …it wakes' : '';
  x.fillText(B.name + st, W / 2, Y - 6 * d);
  for (let k = 0; k < bs.max; k++) {
    const sw = (w - (bs.max - 1) * 6) / bs.max, sx = X + k * (sw + 6);
    x.fillStyle = '#3a1010'; rr(x, sx, Y, sw, 9 * d, 4); x.fill();
    if (k < bs.hp) { x.fillStyle = bs.st === 'tired' ? '#ffd23f' : '#e0503d'; rr(x, sx, Y, sw, 9 * d, 4); x.fill(); }
  }
}
// ---- stress: a red edge and a heartbeat when danger is close
let beatAt = 0;
function drawStress(x, W, H, L, now, sc) {
  if (!me || !myRole() || S.phase !== 'play') return;
  let danger = 0;
  const feet = me.y + P.H;
  if (L.ink != null) danger = Math.max(danger, 1 - (L.ink - feet) / (5 * T));
  if (L.gl != null) danger = Math.max(danger, 1 - (me.x - L.gl) / (7 * T));
  if (lv.boss && L.bs) {
    const plan = CS.bossPlan(lv, L.bs, Party.now()), box = { x: me.x - 10, y: me.y, w: P.W + 20, h: P.H };
    const on = rs => rs.some(r => r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y);
    if (on(plan.hot)) danger = 1; else if (on(plan.warn)) danger = Math.max(danger, 0.75);
    if (plan.tideWarn != null && feet > plan.tideWarn) danger = Math.max(danger, 0.6);
  }
  danger = Math.max(0, Math.min(1, danger));
  if (danger < 0.05) return;
  const pulse = 0.75 + 0.25 * Math.sin(now / (120 - danger * 50));
  const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, 'rgba(160,0,20,0)'); g.addColorStop(1, `rgba(170,0,25,${danger * 0.55 * pulse})`);
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (danger > 0.3 && now - beatAt > 950 - danger * 450) { beatAt = now; sfx.heart(danger); }
}
function hint(x, role, L) {
  const cx = me.x + P.W / 2, cy = me.y + P.H / 2;
  let text = null, X = 0, Y = 0;
  const near = (px, py, d) => Math.hypot(px - cx, py - cy) < d;
  if (role === 'fen') {
    const s = lv.seeds.find(s => !grownLocal.has(s.id) && near((s.tx + 0.5) * T, (s.ty + 0.5) * T, T * 1.8));
    if (s) { text = `${K('power')}: grow`; X = (s.tx + 0.5) * T; Y = s.ty * T - 8; }
  } else {
    const carrying = L.c.some(c => c[2] === 'lumo');
    if (carrying) { text = `${K('power')}: put down`; X = cx; Y = me.y - T - 10; }
    else {
      const c = L.c.find(c => near(c[0] + T / 2, c[1] + T / 2, T * 1.5));
      if (c) { text = `${K('power')}: lift`; X = c[0] + T / 2; Y = c[1] - 8; }
    }
  }
  // signs nearby
  const sg = lv.signs.find(s => near((s.tx + 0.5) * T, (s.ty + 0.5) * T, T * 3));
  if (sg) signBubble(x, sg);
  if (!text) return;
  x.font = 'bold 10px Inter, sans-serif'; const w = x.measureText(text).width + 12;
  rr(x, X - w / 2, Y - 14, w, 15, 7); x.fillStyle = '#ffd23f'; x.fill();
  x.fillStyle = '#3a2a00'; x.textAlign = 'center'; x.fillText(text, X, Y - 3);
}
function signBubble(x, s) {
  const text = s.text.replace(/\bE\b/g, K('power')).replace('Space', K('jump'));
  x.font = '11px Inter, sans-serif';
  const words = text.split(' '), lines = []; let line = '';
  for (const w of words) { if (x.measureText(line + ' ' + w).width > 210 && line) { lines.push(line); line = w; } else line = line ? line + ' ' + w : w; }
  lines.push(line);
  const w = 226, h = lines.length * 14 + 12, X = (s.tx + 0.5) * T - w / 2, Y = s.ty * T - h - 10;
  rr(x, X, Y, w, h, 8); x.fillStyle = '#fffaf0f2'; x.fill(); x.strokeStyle = '#c99a62'; x.lineWidth = 2; x.stroke();
  x.fillStyle = '#4a3420'; x.textAlign = 'left';
  lines.forEach((l, i) => x.fillText(l, X + 8, Y + 18 + i * 14));
}
// ---- tiles
function drawRock(x, X, Y, c, r, pal) {
  x.fillStyle = (c + r) % 2 ? pal.rock : pal.rock2; x.fillRect(X, Y, T, T);
  x.fillStyle = '#0001'; x.fillRect(X + ((c * 7 + r * 3) % 20), Y + ((c * 3 + r * 11) % 22), 6, 4);
  const above = r > 0 && /[#~]/.test(lv.cells[(r - 1) * lv.w + c]) ? lv.cells[(r - 1) * lv.w + c] : null;
  if (!above) { x.fillStyle = pal.top; x.fillRect(X, Y, T, 7); x.fillStyle = pal.top2; for (let k = 0; k < 4; k++) x.fillRect(X + k * 8 + 2, Y + 6, 4, 3); }
}
function drawCrumble(x, X, Y, broken, shaking, pal, t) {
  if (broken) { x.strokeStyle = '#0003'; x.setLineDash([3, 3]); x.strokeRect(X + 2, Y + 2, T - 4, 10); x.setLineDash([]); return; }
  const j = shaking ? Math.sin(t * 60) * 1.5 : 0;
  rr(x, X + 1 + j, Y, T - 2, 14, 3); x.fillStyle = '#c9a77c'; x.fill();
  x.strokeStyle = '#7a5a3a'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(X + 8 + j, Y); x.lineTo(X + 13 + j, Y + 7); x.lineTo(X + 10 + j, Y + 14); x.moveTo(X + 22 + j, Y); x.lineTo(X + 19 + j, Y + 9); x.stroke();
}
function drawThorns(x, X, Y) {
  x.fillStyle = '#5b2a4a';
  for (let k = 0; k < 4; k++) { x.beginPath(); x.moveTo(X + k * 8, Y + T); x.lineTo(X + k * 8 + 4, Y + 12); x.lineTo(X + k * 8 + 8, Y + T); x.fill(); }
  x.fillStyle = '#8d3f6e'; for (let k = 0; k < 4; k++) { x.beginPath(); x.arc(X + k * 8 + 4, Y + 13, 1.5, 0, 7); x.fill(); }
}
function drawGate(x, X, Y, ch, open) {
  const c = GATE_C[ch];
  if (open) { x.fillStyle = c + '33'; x.fillRect(X + 4, Y, T - 8, 4); return; }
  x.fillStyle = '#3b2c22'; x.fillRect(X + 2, Y, T - 4, T);
  x.fillStyle = c; for (let k = 0; k < 3; k++) x.fillRect(X + 6 + k * 8, Y, 4, T);
  x.fillStyle = '#0003'; x.fillRect(X + 2, Y + T / 2 - 2, T - 4, 4);
}
function growK(i) { for (const s of lv.seeds) if (s.grow.includes(i) && fx.growAt[s.id]) return Math.min(1, (performance.now() - fx.growAt[s.id] - s.grow.indexOf(i) * 60) / 300); return 1; }
function drawVine(x, X, Y, t, i) {
  const k = growK(i); if (k <= 0) return;
  x.strokeStyle = '#3f9a45'; x.lineWidth = 4; x.beginPath(); x.moveTo(X + T / 2, Y + T);
  x.bezierCurveTo(X + T / 2 + 6, Y + T * 0.66, X + T / 2 - 6, Y + T * 0.33, X + T / 2, Y + T * (1 - k)); x.stroke();
  x.fillStyle = '#62c35a'; x.beginPath(); x.ellipse(X + T / 2 + 7, Y + T * 0.4, 6 * k, 3.5 * k, 0.5 + Math.sin(t * 2 + i) * 0.1, 0, 7); x.fill();
  x.beginPath(); x.ellipse(X + T / 2 - 7, Y + T * 0.8, 6 * k, 3.5 * k, -0.5, 0, 7); x.fill();
}
function drawBridge(x, X, Y, i) {
  const k = growK(i); if (k <= 0) return;
  rr(x, X, Y + 2, T * k, 11, 4); x.fillStyle = '#7cc46a'; x.fill();
  x.fillStyle = '#4e9a45'; for (let j = 0; j < 3; j++) x.fillRect(X + j * 11 + 3, Y + 4, 2, 7 * k);
}
function drawBloom(x, X, Y, t, i) {
  const k = growK(i); if (k <= 0) return;
  const s = 1 + Math.sin(t * 5) * 0.04;
  x.fillStyle = '#3f9a45'; x.fillRect(X + T / 2 - 2, Y + 14, 4, (T - 14) * k);
  x.fillStyle = '#ff7ab6'; for (let p = 0; p < 6; p++) { x.beginPath(); x.ellipse(X + T / 2 + Math.cos(p) * 9 * k * s, Y + 8 + Math.sin(p) * 3 * k, 7 * k, 4 * k, p, 0, 7); x.fill(); }
  x.fillStyle = '#ffd23f'; x.beginPath(); x.ellipse(X + T / 2, Y + 8, 6 * k, 3 * k, 0, 0, 7); x.fill();
}
function drawSeed(x, s, t) {
  const X = s.tx * T + T / 2, Y = s.ty * T + T;
  x.fillStyle = '#7a5532'; x.beginPath(); x.ellipse(X, Y - 3, 7, 4, 0, 0, 7); x.fill();
  x.strokeStyle = '#5fbf5a'; x.lineWidth = 2; x.beginPath(); x.moveTo(X, Y - 5); x.lineTo(X, Y - 12 - Math.sin(t * 3) * 1.5); x.stroke();
  x.fillStyle = '#7bd35a'; x.beginPath(); x.ellipse(X + 4, Y - 13, 4, 2, -0.5, 0, 7); x.fill(); x.beginPath(); x.ellipse(X - 4, Y - 11, 4, 2, 0.5, 0, 7); x.fill();
  const icon = { vine: '🌿', right: '➡', left: '⬅', bloom: '🌸' }[s.kind];
  x.globalAlpha = 0.55 + Math.sin(t * 3 + s.id) * 0.25; x.font = '11px sans-serif'; x.textAlign = 'center'; x.fillText(icon, X, Y - 18); x.globalAlpha = 1;
}
function drawCrate(x, X, Y) {
  rr(x, X + 1, Y + 1, T - 2, T - 2, 3); x.fillStyle = '#c58b4e'; x.fill(); x.strokeStyle = '#7a4f28'; x.lineWidth = 2.5; x.stroke();
  x.beginPath(); x.moveTo(X + 4, Y + 4); x.lineTo(X + T - 4, Y + T - 4); x.moveTo(X + T - 4, Y + 4); x.lineTo(X + 4, Y + T - 4); x.stroke();
}
// ---- the two heroes (original characters: a paper lantern spirit and a paper fox)
function drawHero(x, role, p, t) {
  const f = p.f < 0 ? -1 : 1, moving = Math.abs(p.vx || 0) > 20 && p.g, step = moving ? Math.sin(t * 16) : 0, air = !p.g && !p.c;
  x.save(); x.translate(P.W / 2, P.H); x.scale(f, 1);
  if (role === 'lumo') {
    const glow = x.createRadialGradient(0, -14, 2, 0, -14, 34); glow.addColorStop(0, '#ffd77a88'); glow.addColorStop(1, '#ffd77a00');
    x.fillStyle = glow; x.fillRect(-34, -48, 68, 68);
    x.strokeStyle = '#5a3a1a'; x.lineWidth = 2.5; x.lineCap = 'round';
    x.beginPath(); x.moveTo(-4, -4); x.lineTo(-4 + step * 3, 0); x.moveTo(4, -4); x.lineTo(4 - step * 3, 0); x.stroke();
    const bob = moving ? Math.abs(step) * 1.5 : Math.sin(t * 3) * 0.8;
    x.fillStyle = '#a83a2a'; rr(x, -8, -27 - bob, 16, 4, 2); x.fill(); rr(x, -7, -7 - bob, 14, 3.5, 1.5); x.fill();
    x.strokeStyle = '#a83a2a'; x.lineWidth = 1.5; x.beginPath(); x.arc(0, -28 - bob, 3, Math.PI, 0); x.stroke();
    const bg = x.createLinearGradient(0, -24, 0, -7); bg.addColorStop(0, '#ffe9a0'); bg.addColorStop(1, '#ffb43a');
    x.fillStyle = bg; x.beginPath(); x.ellipse(0, -15.5 - bob, 11, 9.5, 0, 0, 7); x.fill();
    x.strokeStyle = '#e0902a'; x.lineWidth = 1; for (const k of [-5, 0, 5]) { x.beginPath(); x.ellipse(k * 0.6, -15.5 - bob, Math.abs(k) + 1, 9, 0, 0, 7); x.stroke(); }
    x.fillStyle = '#3a2410'; x.beginPath(); x.arc(2.5, -17 - bob, 1.7, 0, 7); x.arc(7, -17 - bob, 1.7, 0, 7); x.fill();
    x.strokeStyle = '#3a2410'; x.lineWidth = 1; x.beginPath(); x.arc(4.8, -14 - bob, 2, 0.2, Math.PI - 0.2); x.stroke();
    if (air) { x.fillStyle = '#ffd23f'; x.beginPath(); x.arc(-9, -5, 1.5, 0, 7); x.arc(9, -3, 1.2, 0, 7); x.fill(); }
  } else {
    // tail
    x.fillStyle = '#ff8a3c'; x.beginPath(); x.moveTo(-6, -9); x.quadraticCurveTo(-18, -12 + step * 2, -14, -22 + step * 2); x.quadraticCurveTo(-10, -14, -4, -12); x.fill();
    x.fillStyle = '#fff4e6'; x.beginPath(); x.arc(-14, -21 + step * 2, 2.5, 0, 7); x.fill();
    // legs
    x.strokeStyle = '#7a3a12'; x.lineWidth = 2.5; x.lineCap = 'round';
    x.beginPath(); x.moveTo(-3, -5); x.lineTo(-3 + step * 3, 0); x.moveTo(4, -5); x.lineTo(4 - step * 3, 0); x.stroke();
    // body and head
    x.fillStyle = '#ff8a3c'; x.beginPath(); x.ellipse(0, -10, 8, 6.5, 0, 0, 7); x.fill();
    x.beginPath(); x.moveTo(-3, -24); x.lineTo(-1, -32); x.lineTo(3, -24); x.moveTo(3, -24); x.lineTo(7, -31); x.lineTo(9, -22); x.fill();
    x.beginPath(); x.ellipse(3, -19, 8, 6.5, 0, 0, 7); x.fill();
    x.fillStyle = '#fff4e6'; x.beginPath(); x.moveTo(4, -18); x.lineTo(13, -17); x.lineTo(6, -13); x.closePath(); x.fill();
    x.fillStyle = '#2a1a10'; x.beginPath(); x.arc(13, -17, 1.4, 0, 7); x.fill(); x.beginPath(); x.arc(6, -21, 1.5, 0, 7); x.fill();
    x.fillStyle = '#7bd35a'; x.beginPath(); x.ellipse(-2, -27, 4, 2, -0.6, 0, 7); x.fill();
  }
  x.restore();
}

// ---------------------------------------------------------------- start
Party.kickHandler();
Party.boot({
  name: 'Better Together', emblem: '🤝', stage: () => $('stage'),
  onState,
  onEvent: { 'co:s': onSnap, 'co:ev': onEvents },
});
