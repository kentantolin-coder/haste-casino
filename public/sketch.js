// Sketch Clash client. The canvas is always 800x600 inside; every browser replays the same drawing
// operations on it, so fills land in the same place for everyone.
const CW = 800, CH = 600;
let S = null, stageKey = '', ops = [], curTurn = -1, lastMsg = 0, syncAt = 0;
let tool = 'brush', color = '#111111', size = 9, strokeG = Math.floor(Math.random() * 1e6), drawing = null, lastTick = -1;

const sfx = {
  correct: () => [784, 988, 1319].forEach((f, i) => Party.tone(f, 0.16, 'triangle', 0.08, i * 0.07)),
  other: () => Party.tone(1175, 0.08, 'sine', 0.05),
  tick: () => Party.tone(880, 0.04, 'square', 0.03),
  turn: () => { Party.tone(392, 0.12, 'triangle', 0.06); Party.tone(587, 0.16, 'triangle', 0.06, 0.1); },
  reveal: () => [659, 523, 392].forEach((f, i) => Party.tone(f, 0.16, 'triangle', 0.06, i * 0.1)),
  pop: () => Party.tone(500, 0.04, 'square', 0.03),
};

// ---------- state ----------
function onState(v, prev) {
  S = v;
  $('skTurn').textContent = v.totalTurns && v.phase !== 'lobby' ? `${v.tscore ? 'Round' : 'Drawing'} ${v.turn}/${v.totalTurns}` : 'Lobby';
  const key = v.phase === 'lobby' ? 'lobby' : v.phase === 'final' ? 'final' : 'room';
  if (key !== stageKey) { stageKey = key; render(); }
  if (key === 'room') {
    if (v.turn !== curTurn) { curTurn = v.turn; ops = []; drawing = null; blank(); }
    const iDraw = v.drawer === v.me.id;
    if (v.opsN && (iDraw ? ops.length === 0 : v.opsN > ops.length)) sync();
    updateRoom(v, prev);
  } else updateLobby(v); // lobby and the final screen's settings
  if (prev && prev.phase !== 'final' && v.phase === 'final') {
    const st = v.result.standings, w = st.filter(s => s.place === 1), tw = v.result.teams && v.result.teams.filter(t => t.place === 1);
    if (tw && v.result.winners.length) Party.announce({ small: 'Sketch Clash champions', name: tw.map(t => `${t.emoji} ${t.name}`).join(' & '), sub: w.map(s => s.name).join(', '), mine: v.result.winners.includes(v.me.id) });
    else Party.announce({ small: 'Sketch Clash champion', name: v.result.winners.length ? w.map(s => s.name).join(' & ') : '', sub: v.result.winners.length ? `${st[0].score} points` : '', mine: v.result.winners.includes(v.me.id) });
  }
  // sounds for the turn
  if (prev && key === 'room') {
    if (prev.phase !== v.phase && v.phase === 'choose') sfx.turn();
    if (prev.phase === 'draw' && v.phase === 'reveal') sfx.reveal();
    const newly = v.guessed.filter(x => !prev.guessed.includes(x));
    if (newly.includes(v.me.id)) sfx.correct(); else if (newly.length) sfx.other();
  }
}
function sync() { if (Date.now() - syncAt > 800) { syncAt = Date.now(); Party.emit('sk:sync'); } }

// ---------- canvas ----------
let cv = null, cx = null;
function blank() { if (!cx) return; cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, CW, CH); }
function redraw() { blank(); for (const op of ops) renderOp(op); }
function renderOp(op) {
  if (!cx) return;
  if (op.t === 's') {
    const p = op.p;
    cx.strokeStyle = op.c === 'erase' ? '#ffffff' : op.c; cx.lineWidth = op.w; cx.lineCap = 'round'; cx.lineJoin = 'round';
    cx.beginPath(); cx.moveTo(p[0], p[1]);
    if (p.length === 2) cx.lineTo(p[0] + 0.01, p[1]);
    for (let i = 2; i < p.length; i += 2) cx.lineTo(p[i], p[i + 1]);
    cx.stroke();
  } else if (op.t === 'f') flood(op.x, op.y, op.c);
}
// Scanline flood fill with a little tolerance, so anti-aliased edges don't leave gaps.
function flood(x, y, hex) {
  const img = cx.getImageData(0, 0, CW, CH), d = img.data;
  const n = parseInt(hex.slice(1), 16), fr = n >> 16 & 255, fg = n >> 8 & 255, fb = n & 255;
  const i0 = (y * CW + x) * 4, tr = d[i0], tg = d[i0 + 1], tb = d[i0 + 2];
  if (Math.abs(tr - fr) + Math.abs(tg - fg) + Math.abs(tb - fb) < 8) return;
  const same = i => Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) < 110;
  const seen = new Uint8Array(CW * CH), stack = [x, y];
  while (stack.length) {
    const yy = stack.pop(); let xx = stack.pop();
    let i = yy * CW + xx;
    while (xx >= 0 && !seen[i] && same(i * 4)) { xx--; i--; }
    xx++; i++;
    let up = false, down = false;
    while (xx < CW && !seen[i] && same(i * 4)) {
      seen[i] = 1; const k = i * 4; d[k] = fr; d[k + 1] = fg; d[k + 2] = fb; d[k + 3] = 255;
      if (yy > 0) { const a = i - CW; if (!seen[a] && same(a * 4)) { if (!up) { stack.push(xx, yy - 1); up = true; } } else up = false; }
      if (yy < CH - 1) { const b = i + CW; if (!seen[b] && same(b * 4)) { if (!down) { stack.push(xx, yy + 1); down = true; } } else down = false; }
      xx++; i++;
    }
  }
  cx.putImageData(img, 0, 0);
}
const canDraw = () => S && S.phase === 'draw' && S.drawer === S.me.id;
function toCanvas(e) {
  const r = cv.getBoundingClientRect();
  return [Math.max(0, Math.min(CW, Math.round((e.clientX - r.left) / r.width * CW))), Math.max(0, Math.min(CH, Math.round((e.clientY - r.top) / r.height * CH)))];
}
function sendOp(op) { ops.push(op); Party.emit('sk:op', op); }
function flush(final) {
  if (!drawing) return;
  const p = drawing.pts, from = Math.max(0, drawing.sent - 2);
  if (p.length - from >= 4 || (final && drawing.sent === 0)) {
    sendOp({ t: 's', g: drawing.g, c: tool === 'eraser' ? 'erase' : color, w: tool === 'eraser' ? Math.max(18, size) : size, p: p.slice(from) });
    drawing.sent = p.length;
  }
  // keep pieces small
  if (p.length > 300) { drawing.pts = p.slice(-2); drawing.sent = 2; }
}
function bindCanvas() {
  cv = $('skCanvas'); cx = cv.getContext('2d', { willReadFrequently: true });
  redraw();
  cv.addEventListener('pointerdown', e => {
    if (!canDraw()) return;
    e.preventDefault();
    const [x, y] = toCanvas(e);
    if (tool === 'fill') { const op = { t: 'f', g: ++strokeG, c: color, x: Math.min(CW - 1, x), y: Math.min(CH - 1, y) }; renderOp(op); sendOp(op); sfx.pop(); return; }
    cv.setPointerCapture(e.pointerId);
    drawing = { g: ++strokeG, pts: [x, y], sent: 0 };
    renderOp({ t: 's', c: tool === 'eraser' ? 'erase' : color, w: tool === 'eraser' ? Math.max(18, size) : size, p: [x, y] });
  });
  cv.addEventListener('pointermove', e => {
    if (!drawing) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs) {
      const [x, y] = toCanvas(ev), p = drawing.pts, lx = p[p.length - 2], ly = p[p.length - 1];
      if (Math.hypot(x - lx, y - ly) < 2) continue;
      p.push(x, y);
      renderOp({ t: 's', c: tool === 'eraser' ? 'erase' : color, w: tool === 'eraser' ? Math.max(18, size) : size, p: [lx, ly, x, y] });
    }
  });
  const end = () => { if (drawing) { flush(true); drawing = null; } };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
}
setInterval(() => { if (drawing) flush(false); }, 45);

// ---------- layout ----------
function render() {
  const st = $('stage');
  if (stageKey === 'lobby') { st.innerHTML = lobbyHTML(S); bindLobby(); return; }
  if (stageKey === 'final') { st.innerHTML = finalHTML(S); bindLobby(); return; }
  lastMsg = 0;
  st.innerHTML = `<div class="sk-room">
    <aside class="sk-players glass" id="skPlayers"></aside>
    <section class="sk-board">
      <div class="sk-wordbar"><div class="sk-timer" id="skTimer"><b id="skSecs"></b></div><div class="sk-word" id="skWord"></div><div class="sk-info" id="skInfo"></div></div>
      <div class="sk-canvas-wrap"><canvas id="skCanvas" width="${CW}" height="${CH}"></canvas><div class="sk-overlay hidden" id="skOverlay"></div></div>
      <div class="sk-tools hidden" id="skTools"></div>
    </section>
    <aside class="sk-chat glass"><div class="sk-msgs" id="skMsgs"></div>
      <form id="skForm" autocomplete="off"><input id="skInput" maxlength="80" placeholder="Type your guess…" enterkeyhint="send"><button class="btn primary">➤</button></form></aside>
  </div>`;
  bindCanvas();
  $('skForm').onsubmit = e => { e.preventDefault(); const t = $('skInput').value.trim(); if (!t) return; Party.emit('sk:guess', t); $('skInput').value = ''; };
}
function toolsHTML(v) {
  return `<div class="sk-palette">${v.palette.map(c => `<button class="sk-sw ${color === c && tool !== 'eraser' ? 'on' : ''}" data-color="${c}" style="--c:${c}"></button>`).join('')}</div>
    <div class="sk-sizes">${v.sizes.map(s => `<button class="sk-size ${size === s ? 'on' : ''}" data-size="${s}"><i style="width:${Math.min(26, s)}px;height:${Math.min(26, s)}px"></i></button>`).join('')}</div>
    <div class="sk-acts">
      <button class="sk-tool ${tool === 'brush' ? 'on' : ''}" data-tool="brush" title="Brush">🖌️</button>
      <button class="sk-tool ${tool === 'fill' ? 'on' : ''}" data-tool="fill" title="Fill">🪣</button>
      <button class="sk-tool ${tool === 'eraser' ? 'on' : ''}" data-tool="eraser" title="Eraser">🧽</button>
      <button class="sk-tool" data-act="undo" title="Undo (Ctrl+Z)">↶</button>
      <button class="sk-tool" data-act="clear" title="Clear">🗑️</button></div>`;
}
function bindTools() {
  const t = $('skTools');
  t.querySelectorAll('[data-color]').forEach(b => b.onclick = () => { color = b.dataset.color; if (tool === 'eraser') tool = 'brush'; refreshTools(); });
  t.querySelectorAll('[data-size]').forEach(b => b.onclick = () => { size = +b.dataset.size; refreshTools(); });
  t.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => { tool = b.dataset.tool; refreshTools(); });
  t.querySelector('[data-act=undo]').onclick = () => Party.emit('sk:undo');
  t.querySelector('[data-act=clear]').onclick = () => { if (confirm('Clear the drawing?')) Party.emit('sk:clear'); };
}
function refreshTools() { const t = $('skTools'); t.innerHTML = toolsHTML(S); bindTools(); cv.dataset.tool = tool; }

function updateRoom(v, prev) {
  const iDraw = v.drawer === v.me.id, drawerP = v.players.find(p => p.id === v.drawer);
  // players
  const myTeam = v.teams && v.teams.list && v.teams.list.find(t => t.i === v.teams.mine);
  $('skPlayers').innerHTML = (v.tscore ? `<div class="sk-tboard">${TeamsUI.boardHTML(v.teams, v.tscore)}</div>` : '') + [...v.players].sort((a, b) => b.score - a.score).map((p, i) => `<div class="sk-p ${p.id === v.me.id ? 'me' : ''} ${p.guessed ? 'got' : ''} ${p.drawing ? 'drawing' : ''} ${p.connected ? '' : 'off'}">
      <span class="rk">#${i + 1}</span>${avatar(p)}<b>${TeamsUI.tagHTML(v.teams, p.id)}${esc(p.name)}</b><span class="sc">${p.score}</span>${p.drawing ? '<i class="sk-tag">✏️</i>' : p.guessed ? '<i class="sk-tag">✓</i>' : ''}
      ${v.isHost && p.id !== v.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</div>`).join('');
  // word bar
  const w = $('skWord');
  if (v.phase === 'draw') w.innerHTML = v.word ? `<span class="known">${esc(v.word)}</span>${iDraw ? '<small>draw this!</small>' : '<small>you got it!</small>'}` : `<span class="hint">${[...v.hint].map(c => c === ' ' ? '<i class="gap"></i>' : `<i>${c === '_' ? '' : esc(c)}</i>`).join('')}</span><small>${v.hint.replace(/[^_a-z0-9]/gi, '').length} letters</small>`;
  else if (v.phase === 'choose') w.innerHTML = `<small>${iDraw ? 'Pick a word to draw' : `${esc(drawerP?.name || '')} is choosing…`}</small>`;
  else if (v.phase === 'reveal' && v.last) w.innerHTML = `<span class="known">${esc(v.last.word)}</span><small>the word was</small>`;
  $('skInfo').innerHTML = drawerP ? `${avatar(drawerP)}<span>${iDraw ? (myTeam ? `You are drawing for ${esc(myTeam.name)}` : 'You are drawing') : `<b>${esc(drawerP.name)}</b> is drawing${myTeam ? ' for your team' : ''}`}</span>` : '';
  // overlay
  const ov = $('skOverlay');
  if (v.phase === 'choose') {
    ov.classList.remove('hidden');
    ov.innerHTML = iDraw ? `<div class="sk-choose"><h3>Choose a word to draw</h3><div>${v.choices.map((c, i) => `<button class="btn primary" data-pick="${i}">${esc(c)}</button>`).join('')}</div><small>A word is picked for you when time runs out.</small></div>`
      : `<div class="sk-choose">${drawerP ? avatar(drawerP, 'big') : ''}<h3>${esc(drawerP?.name || 'The artist')} is choosing a word…</h3><small>Get ready to guess!</small></div>`;
    ov.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => Party.emit('sk:choose', +b.dataset.pick));
  } else if (v.phase === 'reveal' && v.last) {
    ov.classList.remove('hidden');
    const got = v.players.filter(p => v.last.guessed.includes(p.id));
    const teamLine = v.last.teams && v.teams.list ? `<div class="sk-treveal">${v.last.teams.map(lt => { const t = v.teams.list.find(x => x.i === lt.i); const d = v.players.find(p => p.id === lt.drawer); return t ? `<div style="--tc:${t.color}"><b>${t.emoji} ${esc(t.name)}</b><small>${d ? esc(d.name) + ' drew' : 'no artist'} · ${lt.guessed}/${lt.of} got it</small></div>` : ''; }).join('')}</div>` : '';
    ov.innerHTML = `<div class="sk-choose reveal"><small>The word was</small><h2>${esc(v.last.word)}</h2>${teamLine}
      <p>${got.length ? `${got.length} player${got.length === 1 ? '' : 's'} got it: ${got.slice(0, 8).map(p => esc(p.name)).join(', ')}${got.length > 8 ? '…' : ''}` : 'Nobody got it!'}</p>
      <small>${v.turn < v.totalTurns ? 'Next drawing coming up…' : 'Final scores coming up…'}</small></div>`;
  } else ov.classList.add('hidden');
  // tools
  const tools = $('skTools');
  const showTools = iDraw && v.phase === 'draw';
  if (showTools && tools.classList.contains('hidden')) { tools.classList.remove('hidden'); refreshTools(); }
  if (!showTools) tools.classList.add('hidden');
  cv.classList.toggle('can', showTools);
  // chat
  const box = $('skMsgs'), atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const fresh = v.msgs.filter(m => m.n > lastMsg);
  if (fresh.length && lastMsg === 0) box.innerHTML = '';
  for (const m of fresh) {
    const el = document.createElement('div');
    el.className = `sk-m ${m.kind} ${m.secret ? 'secret' : ''} ${m.drawer ? 'drawer' : ''}`;
    el.innerHTML = m.kind === 'chat' ? `<b>${esc(m.name)}</b> ${esc(m.text)}` : esc(m.text);
    box.appendChild(el);
    lastMsg = m.n;
  }
  while (box.children.length > 120) box.firstChild.remove();
  if (fresh.length && (atBottom || fresh.some(m => m.from === v.me.id))) box.scrollTop = box.scrollHeight;
  const inp = $('skInput');
  inp.placeholder = iDraw && v.phase === 'draw' ? (myTeam ? "Talk to your team (you can't type the word)" : "Chat (you can't type the word)") : v.word && !iDraw ? (myTeam ? 'Chat with your team' : 'Chat with players who got it') : myTeam ? 'Guess (only your team sees it)…' : 'Type your guess…';
}

// ---------- lobby / final ----------
function chipsHTML(v) {
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === v.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${v.isHost && p.id !== v.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function settingsHTML(v) {
  const s = v.settings, dis = v.isHost ? '' : 'disabled';
  const seg = (key, opts) => `<div class="seg rc-seg">${opts.map(([val, label]) => `<button data-set="${key}" data-val="${val}" class="${String(s[key]) === String(val) ? 'on' : ''}" ${dis}>${label}</button>`).join('')}</div>`;
  const packs = [...Object.entries(v.packs).map(([k, p]) => [k, `${p.name}<small>${p.count} words</small>`]), ['mix', 'Mix<small>everything</small>'], ['custom', `Custom<small>${s.customCount} words</small>`]];
  return `<div id="skSet" class="sk-set">
    <h3>Drawing time</h3>${seg('drawTime', [45, 60, 80, 100, 120].map(n => [n, n + 's']))}
    <h3>Drawings</h3>${seg('turns', [['all', 'Everyone once'], [5, '5'], [10, '10'], [15, '15'], [20, '20']])}
    <h3>Words</h3>${seg('pack', packs)}
    ${v.isHost ? `<label class="sk-custom">Your own words <small>(comma or one per line · used by "Custom", added to the others)</small>
      <textarea id="skCustom" rows="3" placeholder="e.g. Tita Baby, our dog Bantay, Boracay, office printer">${esc((s.custom || []).join(', '))}</textarea></label>` : '<p class="muted small">The host picks these.</p>'}
  </div>`;
}
function lobbyHTML(v) {
  return `<div class="bg-lobby">
    <div class="glass bg-lobby-main">
      <h2>🎨 Sketch Clash</h2>
      <ul class="rc-how">
        <li>Each turn one player draws a secret word. Everyone else types guesses in the chat.</li>
        <li>Guess sooner to score more. The artist scores for every player who gets it.</li>
        <li>Letters are revealed as hints when time runs low. Close guesses get a "close!" nudge.</li>
        <li>Once you guess it, your chat is only seen by others who got it. No spoilers!</li>
      </ul>
      <div class="sk-demo"><canvas id="skDemo" width="400" height="220"></canvas></div>
    </div>
    <div class="glass bg-lobby-side">
      ${Party.inviteHTML()}
      <div class="qz-pcount"><b id="skN">${v.players.length}</b> / ${v.settings.maxPlayers} players</div>
      <div class="qz-chips" id="skChips">${chipsHTML(v)}</div>
      ${settingsHTML(v)}
      <div id="skTeams">${teamsLobbyHTML(v)}</div>
      <div id="botsBox"></div>
      ${v.isHost ? `<button class="btn primary wide shine" id="startBtn" ${v.players.filter(p => p.connected).length < 2 ? 'disabled' : ''}>🎨 Start the game</button>
        ${v.players.length < 2 ? '<p class="muted small">You need at least 2 players. Send the invite link!</p>' : ''}` : '<p class="muted">Waiting for the host to start…</p>'}
    </div></div>`;
}
function teamsLobbyHTML(v) {
  return TeamsUI.settingsHTML(v.teams, v.isHost, { note: "Every team has its own artist and canvas. All teams draw the same word and only your own team sees your guesses. A team's score is its members' average. Needs 4+ players." })
    + TeamsUI.teamsHTML(v.teams);
}
function updateLobby(v) {
  const tm = $('skTeams'), k = JSON.stringify(v.teams);
  if (tm && tm.dataset.k !== k && !(document.activeElement && document.activeElement.matches('.tm-name'))) { tm.dataset.k = k; tm.innerHTML = teamsLobbyHTML(v); TeamsUI.bind(tm, TeamsUI.socketSend(Party.socket)); }
  const c = $('skChips'); if (c) c.innerHTML = chipsHTML(v);
  const n = $('skN'); if (n) n.textContent = v.players.length;
  const st = $('skSet'), ta = $('skCustom');
  if (st && !(ta && document.activeElement === ta)) { st.outerHTML = settingsHTML(v); bindLobby(); }
  const b = $('startBtn'); if (b && v.phase === 'lobby') b.disabled = v.players.filter(p => p.connected).length < 2;
}
function bindLobby() {
  const st = $('stage');
  TeamsUI.bind(st, TeamsUI.socketSend(Party.socket));
  st.querySelectorAll('[data-set]').forEach(b => b.onclick = () => Party.emit('sk:settings', { [b.dataset.set]: b.dataset.val }));
  const ta = $('skCustom'); if (ta) ta.onchange = () => Party.emit('sk:settings', { custom: ta.value });
  if ($('startBtn')) $('startBtn').onclick = () => { if (ta) Party.emit('sk:settings', { custom: ta.value }); Party.emit('host:start'); };
  demo();
}
// A little self-drawing doodle in the lobby.
function demo() {
  const c = $('skDemo'); if (!c) return;
  const x = c.getContext('2d'); let t = 0;
  const path = Array.from({ length: 220 }, (_, i) => { const a = i / 220 * Math.PI * 2; return [200 + Math.cos(a) * 70 + Math.cos(a * 3) * 12, 110 + Math.sin(a) * 70 + Math.sin(a * 2) * 10]; });
  const tick = () => {
    if (!c.isConnected) return;
    if (t === 0) { x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 220); }
    x.strokeStyle = ['#c0392b', '#2980b9', '#27ae60'][Math.floor(Date.now() / 6000) % 3]; x.lineWidth = 6; x.lineCap = 'round';
    if (t < path.length - 1) { x.beginPath(); x.moveTo(...path[t]); x.lineTo(...path[t + 1]); x.stroke(); }
    t = (t + 1) % (path.length + 60);
    requestAnimationFrame(tick);
  };
  tick();
}
function finalHTML(v) {
  const r = v.result, st = r.standings, badges = v.badges || {}, mine = st.find(s => s.id === v.me.id), b = mine && badges[mine.id], won = r.winners.includes(v.me.id);
  const champ = r.teams ? (TeamsUI.champHTML(r, 'Sketch Clash', `${r.teams[0].score} pts average`) || '<div class="qz-champ none"><h2>No winner this time</h2></div>') : r.winners.length ? `<div class="qz-champ"><div class="crown">👑</div><small>Sketch Clash champion</small><h2>${esc(st.filter(s => s.place === 1).map(s => s.name).join(' & '))}</h2><span>${st[0].score} points</span></div>` : '<div class="qz-champ none"><h2>No winner this time</h2></div>';
  return `<div class="qz-final">
    ${champ}
    ${r.teams ? TeamsUI.resultsHTML(r, v.me.id, x => `${x} pts avg`) : Party.podiumHTML(st.slice(0, 3), x => `${x.score} pts`)}
    ${mine ? `<div class="qz-mine big ${won ? 'won' : ''}">${won ? `<div class="qz-youwon">🏆 ${r.teams ? 'Your team won' : 'You won'} Sketch Clash!</div>` : r.teams ? `Your team finished <b>${ord(mine.place)}</b> of ${r.teams.length}` : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${mine.score} points${b ? ' · ' + titleChip(b) : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${v.isHost ? '<button class="btn primary shine" id="startBtn">🎨 Play again</button>' : '<p class="muted">Waiting for the host to start a new game…</p>'}</div>
    ${v.isHost ? `<div class="glass rc-host-set">${settingsHTML(v)}<div id="botsBox"></div><div id="skTeams">${teamsLobbyHTML(v)}</div></div>` : v.teams && v.teams.on && v.teams.mode === 'pick' ? `<div class="glass rc-host-set"><div id="skTeams">${teamsLobbyHTML(v)}</div></div>` : ''}
    <div class="glass qz-results"><h3>Final scores</h3><table class="qz-table"><thead><tr><th>#</th><th>Player</th><th>Points</th></tr></thead><tbody>
      ${st.map(x => `<tr class="${x.id === v.me.id ? 'me' : ''}"><td>${x.place <= 3 && x.score > 0 ? MEDAL[x.place - 1] : x.place}</td><td>${avatar(x)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td><td>${x.score}</td></tr>`).join('')}
      </tbody></table>
      <p class="muted small">${v.counted ? 'Wins and podiums are saved to the Sketch Hall of Fame.' : 'Play with 2 or more players to count toward the Hall of Fame.'} <a href="/leaderboard#sketch" target="_blank">🏆 Hall of Fame</a></p></div>
  </div>`;
}

// ---------- timer ----------
setInterval(() => {
  if (!S || stageKey !== 'room' || !S.deadline) return;
  const left = Math.max(0, S.deadline - Party.now()), secs = Math.ceil(left / 1000);
  const total = S.phase === 'draw' ? S.settings.drawTime * 1000 : S.phase === 'choose' ? 12000 : 5000;
  const el = $('skTimer'); if (!el) return;
  el.style.setProperty('--p', (left / total).toFixed(3));
  el.classList.toggle('low', S.phase === 'draw' && secs <= 10);
  $('skSecs').textContent = secs;
  if (S.phase === 'draw' && secs <= 10 && secs !== lastTick && secs > 0) { lastTick = secs; sfx.tick(); }
}, 100);
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && canDraw()) { e.preventDefault(); Party.emit('sk:undo'); }
});

Party.kickHandler();
Party.boot({
  name: 'Sketch Clash', emblem: '🎨', stage: () => $('stage'), onState: (v, p) => { onState(v, p); BotsUI.mount($('botsBox'), v.botInfo, v.isHost, Party.socket); },
  onEvent: {
    'sk:op': ({ turn, i, op }) => {
      if (turn !== curTurn) return;
      if (i === ops.length) { ops.push(op); renderOp(op); } else if (i > ops.length) sync();
    },
    'sk:ops': ({ turn, ops: list }) => { if (turn === curTurn) { ops = list; redraw(); } },
  },
});
