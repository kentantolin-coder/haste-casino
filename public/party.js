// Shared plumbing for the party pages (Bingo Hall, Sketch Clash): joining, invite link, sound,
// podium and winner announcement. Each page calls Party.boot({ ... }) with its own render hooks.
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const MEDAL = ['🥇', '🥈', '🥉'];
const AV_COLORS = ['#e0503d', '#2f6fc0', '#e9b44c', '#2fae6a', '#9b5fe0', '#ff7ab6', '#16a085', '#ff9f1c', '#2de2e6', '#c0392b'];
const avColor = id => AV_COLORS[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length];
// first letters of the words, by whole characters (so emoji never split); a bot shows its robot face
const initials = name => {
  const n = String(name || '?').trim();
  if (n.startsWith('🤖')) return '🤖';
  return n.split(/\s+/).map(w => Array.from(w)[0] || '').join('').slice(0, 4).toUpperCase().replace(/^((?:[\uD800-\uDBFF][\uDC00-\uDFFF]|.){2}).*$/, '$1') || '?';
};
const avatar = (p, cls = '') => `<i class="pt-av ${cls}" style="--c:${p.color || avColor(p.id)}">${esc(initials(p.name))}</i>`;
const titleChip = b => (b ? `<span class="qz-title-chip" style="--tc:${b.color}">${esc(b.title)}</span>` : '');

const Party = {
  gameId: decodeURIComponent(location.pathname.split('/').pop()),
  pid: localStorage.feltId || (localStorage.feltId = crypto.randomUUID()),
  socket: null, S: null, offset: 0, muted: localStorage.hasteMuted === '1', actx: null, cfg: null,
  now() { return Date.now() + this.offset; },

  tone(freq, dur = 0.1, type = 'sine', vol = 0.1, delay = 0) {
    if (this.muted) return;
    try {
      this.actx ||= new (window.AudioContext || window.webkitAudioContext)();
      const a = this.actx, t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
    } catch {}
  },
  toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(this.toastT); this.toastT = setTimeout(() => t.classList.add('hidden'), 2600);
  },
  invite() { return `${location.origin}/game/${this.gameId}`; },
  async copyInvite() { try { await navigator.clipboard.writeText(this.invite()); this.toast('Invite link copied'); } catch { prompt('Copy this link', this.invite()); } },
  inviteHTML() { return `<div class="qz-invite"><input readonly value="${esc(this.invite())}" onclick="this.select()"><button class="btn" onclick="Party.copyInvite()">Copy</button></div>`; },
  emit(...a) { this.socket && this.socket.emit(...a); },

  // cfg: { name, emblem, stage, onState(v, prev), onEvent: { name: fn } }
  async boot(cfg) {
    this.cfg = cfg;
    $('copyLink').onclick = () => this.copyInvite();
    const sb = $('soundBtn');
    sb.textContent = this.muted ? '🔇' : '🔊';
    sb.onclick = () => { this.muted = !this.muted; localStorage.hasteMuted = this.muted ? '1' : '0'; sb.textContent = this.muted ? '🔇' : '🔊'; if (this.muted && window.speechSynthesis) speechSynthesis.cancel(); };
    let info;
    try { const r = await fetch(`/api/quiz/${encodeURIComponent(this.gameId)}/info?p=${encodeURIComponent(this.pid)}`); if (!r.ok) throw 0; info = await r.json(); }
    catch { cfg.stage().innerHTML = `<div class="qz-card qz-center"><h1>Game not found</h1><p class="muted">The link may be wrong, or the server restarted.</p><a class="btn primary" href="/">Back to the lobby</a></div>`; return; }
    if (info.isHost || info.joined || localStorage['joined:' + this.gameId]) this.connect(localStorage.feltName || '');
    else this.showJoin(info);
  },
  showJoin(info, err = '') {
    const c = this.cfg;
    c.stage().innerHTML = `<form class="qz-card qz-join" id="joinForm">
      <div class="qz-emblem">${c.emblem}</div><h1>${esc(c.name)}</h1>
      <p class="muted">${info.count}/${info.max} players${info.phase && info.phase !== 'lobby' ? ' · a game is on, you can jump in' : ''}</p>
      <label>Your nickname <input id="nick" maxlength="16" required autocomplete="off" placeholder="e.g. Sam" value="${esc(localStorage.feltName || '')}"></label>
      ${err ? `<p class="qz-err">${esc(err)}</p>` : ''}
      <button class="btn primary wide shine">⚡ Join</button></form>`;
    $('nick').focus();
    $('joinForm').onsubmit = e => {
      e.preventDefault();
      const n = $('nick').value.trim(); if (!n) return;
      localStorage.feltName = n; localStorage['joined:' + this.gameId] = '1'; this.connect(n);
    };
  },
  connect(name) {
    if (this.socket) return;
    const s = this.socket = io();
    let joinError = '';
    s.on('connect', () => s.emit('join', { gameId: this.gameId, playerId: this.pid, name }));
    s.on('notfound', () => { this.cfg.stage().innerHTML = '<div class="qz-card qz-center"><h1>Game not found</h1><a class="btn primary" href="/">Back to the lobby</a></div>'; });
    s.on('toast', msg => { if (/full/i.test(msg)) { joinError = msg; delete localStorage['joined:' + this.gameId]; } this.toast(msg); });
    s.on('state', v => {
      this.offset = v.serverTime - Date.now();
      const prev = this.S; this.S = v;
      $('ptCount').textContent = `👥 ${v.players.length}/${v.settings.maxPlayers}`;
      if (!v.me) return this.showJoin({ count: v.players.length, max: v.settings.maxPlayers, phase: v.phase }, joinError);
      this.cfg.onState(v, prev);
    });
    for (const [ev, fn] of Object.entries(this.cfg.onEvent || {})) s.on(ev, fn);
  },

  // ----- results -----
  podiumHTML(top, sub) {
    return `<div class="qz-podium">${[top[1], top[0], top[2]].map((x, i) => !x ? '<div class="qz-pod empty"></div>' : `<div class="qz-pod p${x.place}" style="--d:${[0.6, 1.0, 0.3][i]}s">
      <div class="who">${avatar(x, 'av')}<b>${esc(x.name)}</b><span>${sub(x)}</span></div>
      <div class="col"><span class="qz-medal">${MEDAL[x.place - 1] || ''}</span><span class="pl">${x.place}</span></div></div>`).join('')}</div>`;
  },
  // A drumroll, then the champion's name.
  announce({ small, title = 'And the winner is', name, sub, mine }) {
    const ov = document.createElement('div');
    ov.className = 'qz-announce';
    ov.innerHTML = `<div class="stage1"><small>${esc(small)}</small><h2>${esc(title)}<span class="dots"><i>.</i><i>.</i><i>.</i></span></h2></div>
      <div class="stage2">${name ? `<div class="crown">👑</div><small>${esc(small)}</small><h1>${esc(name)}</h1><span class="pts">${esc(sub || '')}</span>
        ${mine ? '<div class="qz-youwon">🏆 That\'s you! Congratulations!</div>' : ''}` : '<h1>No winner this time</h1>'}
        <button class="btn primary shine">See results</button></div>`;
    document.body.appendChild(ov);
    for (let i = 0; i < 18; i++) this.tone(140 + (i % 2) * 20, 0.05, 'triangle', 0.05 + i * 0.004, i * 0.11);
    setTimeout(() => { ov.classList.add('go'); [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.2, 'triangle', 0.1, i * 0.1)); }, 2100);
    const close = () => { ov.classList.add('out'); setTimeout(() => ov.remove(), 500); };
    ov.querySelector('button').onclick = close;
    setTimeout(() => ov.isConnected && close(), 7500);
  },
  // ----- teams (duos, trios, squads) -----
  // T is the view's teams: { on, size, mode, slots | list, mine }. In the lobby, players can pick a team (pick mode)
  // and rename their own; during a game the formed teams are shown.
  teamsHTML(T, { editable = true } = {}) {
    if (!T || !T.on) return '';
    const word = { 2: 'duos', 3: 'trios', 4: 'squads of 4' }[T.size];
    const cards = T.list || T.slots || [];
    const head = T.list ? '' : T.mode === 'pick'
      ? `<p class="muted small">Pick a team (up to ${T.size} each). Anyone who doesn't pick is placed when the game starts.</p>`
      : `<p class="muted small">Teams (${word}) are shuffled when the game starts.${editable ? ' Want to choose? The host can switch to "Pick teams".' : ''}</p>`;
    if (!T.list && T.mode !== 'pick') return `<div class="tm-wrap">${head}</div>`;
    return `<div class="tm-wrap">${head}<div class="tm-grid">${cards.map(t => {
      const mine = T.mine === t.i;
      return `<div class="tm-card ${mine ? 'mine' : ''}" style="--tc:${t.color}">
        <div class="tm-head"><span class="tm-emoji">${t.emoji}</span>${mine && editable ? `<input class="tm-name" data-tname maxlength="18" value="${esc(t.name)}" title="Rename your team">` : `<b>${esc(t.name)}</b>`}</div>
        <div class="tm-members">${t.names.length ? t.names.map(n => `<span>${esc(n)}</span>`).join('') : '<i class="muted">empty</i>'}</div>
        ${!T.list && !mine && editable ? `<button class="btn ghost tm-join" data-tpick="${t.i}">Join</button>` : ''}</div>`;
    }).join('')}</div></div>`;
  },
  // standings by team: { i: score } with this round's gains
  teamBoardHTML(T, score = {}, gains = {}, showGains = false) {
    if (!T || !T.list) return '';
    const rows = [...T.list].sort((a, b) => (score[b.i] || 0) - (score[a.i] || 0));
    return `<div class="tm-board">${rows.map((t, k) => `<div class="tm-row ${T.mine === t.i ? 'mine' : ''}" style="--tc:${t.color}">
      <span class="rk">#${k + 1}</span><span class="tm-emoji">${t.emoji}</span><div class="tm-who"><b>${esc(t.name)}</b><small>${t.names.map(esc).join(', ')}</small></div>
      ${showGains && gains[t.i] ? `<i class="pl-gain">+${gains[t.i]}</i>` : ''}<span class="sc">${score[t.i] || 0}</span></div>`).join('')}</div>`;
  },
  // team picks and renames; send(a, v) passes them to the game
  bindTeams(root, send) {
    root.querySelectorAll('[data-tpick]').forEach(b => b.onclick = () => send('tpick', +b.dataset.tpick));
    root.querySelectorAll('[data-tname]').forEach(inp => {
      inp.onchange = () => send('tname', inp.value);
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); };
    });
  },
  teamResultsHTML(r, meId) {
    if (!r || !r.teams) return '';
    return `<div class="glass qz-results"><h3>Team results</h3><div class="tm-board">${r.teams.map(t => `<div class="tm-row ${t.members.includes(meId) ? 'mine' : ''}" style="--tc:${t.color}">
      <span class="rk">${t.place <= 3 ? MEDAL[t.place - 1] : '#' + t.place}</span><span class="tm-emoji">${t.emoji}</span>
      <div class="tm-who"><b>${esc(t.name)}</b><small>${t.members.map(m => esc((r.standings.find(s => s.id === m) || {}).name || '?')).join(', ')}</small></div><span class="sc">${t.score}</span></div>`).join('')}</div></div>`;
  },
  kickHandler() {
    document.addEventListener('click', e => {
      const k = e.target.closest('[data-kick]');
      if (!k || !this.S?.isHost) return;
      const p = this.S.players.find(x => x.id === k.dataset.kick);
      if (p && confirm(`Remove ${p.name}?`)) this.emit('host:kick', p.id);
    });
  },
};
