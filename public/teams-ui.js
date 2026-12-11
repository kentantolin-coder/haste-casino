// Teams (duos, trios, squads of 4) on every party page: the lobby picker, the team scoreboard and the results.
// T is the view's teams: { on, size, mode, slots | list, mine }.
window.TeamsUI = (() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MEDAL = ['🥇', '🥈', '🥉'];
  const WORD = { 2: 'duos', 3: 'trios', 4: 'squads of 4' };

  // Host switches for the team mode of an existing game: off / on, team size, shuffle or pick.
  function settingsHTML(T, isHost, { label = 'Team mode', note = '' } = {}) {
    if (!T) return '';
    const dis = isHost ? '' : 'disabled';
    const seg = (key, opts, cur) => `<div class="seg rc-seg">${opts.map(([v, l]) => `<button type="button" data-tset="${key}" data-val="${v}" class="${String(cur) === String(v) ? 'on' : ''}" ${dis}>${l}</button>`).join('')}</div>`;
    return `<div class="tm-set"><h3>${esc(label)}</h3>${seg('on', [[false, 'Solo'], [true, '🤝 Teams']], T.on)}
      ${T.on ? `${seg('size', [[2, 'Duos'], [3, 'Trios'], [4, 'Squads of 4']], T.size)}${seg('mode', [['shuffle', 'Shuffle'], ['pick', 'Pick teams']], T.mode)}` : ''}
      ${T.on && note ? `<p class="muted small">${note}</p>` : ''}</div>`;
  }
  function teamsHTML(T, { editable = true } = {}) {
    if (!T || !T.on) return '';
    const cards = T.list || T.slots || [];
    const head = T.list ? '' : T.mode === 'pick'
      ? `<p class="muted small">Pick a team (up to ${T.size} each). Anyone who doesn't pick is placed when the game starts.</p>`
      : `<p class="muted small">Teams (${WORD[T.size]}) are shuffled when the game starts.${editable ? ' Want to choose? The host can switch to "Pick teams".' : ''}</p>`;
    if (!T.list && T.mode !== 'pick') return `<div class="tm-wrap">${head}</div>`;
    return `<div class="tm-wrap">${head}<div class="tm-grid">${cards.map(t => {
      const mine = T.mine === t.i;
      return `<div class="tm-card ${mine ? 'mine' : ''}" style="--tc:${t.color}">
        <div class="tm-head"><span class="tm-emoji">${t.emoji}</span>${mine && editable ? `<input class="tm-name" data-tname maxlength="18" value="${esc(t.name)}" title="Rename your team">` : `<b>${esc(t.name)}</b>`}</div>
        <div class="tm-members">${t.names.length ? t.names.map(n => `<span>${esc(n)}</span>`).join('') : '<i class="muted">empty</i>'}</div>
        ${!T.list && !mine && editable ? `<button type="button" class="btn ghost tm-join" data-tpick="${t.i}">Join</button>` : ''}</div>`;
    }).join('')}</div></div>`;
  }
  // standings by team: score = { teamIndex: points }, with this round's gains
  function boardHTML(T, score = {}, gains = {}, showGains = false, fmt = x => x) {
    if (!T || !T.list) return '';
    const rows = [...T.list].sort((a, b) => (score[b.i] || 0) - (score[a.i] || 0));
    return `<div class="tm-board">${rows.map((t, k) => `<div class="tm-row ${T.mine === t.i ? 'mine' : ''}" style="--tc:${t.color}">
      <span class="rk">#${k + 1}</span><span class="tm-emoji">${t.emoji}</span><div class="tm-who"><b>${esc(t.name)}</b><small>${t.names.map(esc).join(', ')}</small></div>
      ${showGains && gains[t.i] ? `<i class="pl-gain">+${gains[t.i]}</i>` : ''}<span class="sc">${fmt(score[t.i] || 0)}</span></div>`).join('')}</div>`;
  }
  // send(a, v): a is tpick, tname or tset ({ key: value })
  function bind(root, send) {
    root.querySelectorAll('[data-tpick]').forEach(b => b.onclick = () => send('tpick', +b.dataset.tpick));
    root.querySelectorAll('[data-tset]').forEach(b => b.onclick = () => {
      const k = b.dataset.tset, v = b.dataset.val;
      send('tset', { [k]: k === 'on' ? v === 'true' : k === 'size' ? +v : v });
    });
    root.querySelectorAll('[data-tname]').forEach(inp => {
      inp.onchange = () => send('tname', inp.value);
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); };
    });
  }
  // the usual sender for games outside the talk-and-vote engine
  const EV = { tpick: 'tm:tpick', tname: 'tm:tname', tset: 'tm:tset' };
  const socketSend = socket => (a, v) => EV[a] && socket.emit(EV[a], v);
  function resultsHTML(r, meId, fmt = x => x) {
    if (!r || !r.teams) return '';
    return `<div class="glass qz-results"><h3>Team results</h3><div class="tm-board">${r.teams.map(t => `<div class="tm-row ${t.members.includes(meId) ? 'mine' : ''}" style="--tc:${t.color}">
      <span class="rk">${t.place <= 3 ? MEDAL[t.place - 1] : '#' + t.place}</span><span class="tm-emoji">${t.emoji}</span>
      <div class="tm-who"><b>${esc(t.name)}</b><small>${t.members.map(m => esc((r.standings.find(s => s.id === m) || {}).name || '?')).join(', ')}</small></div><span class="sc">${fmt(t.score, t)}</span></div>`).join('')}</div></div>`;
  }
  // a banner naming the winning team(s)
  function champHTML(r, title, sub = '') {
    if (!r || !r.teams || !r.winners.length) return '';
    const top = r.teams.filter(t => t.place === 1);
    return `<div class="qz-champ" style="--tc:${top[0].color}"><div class="crown">👑</div><small>${esc(title)} champions</small><h2>${top.map(t => `${t.emoji} ${esc(t.name)}`).join(' & ')}</h2>
      <span>${top.map(t => t.members.map(m => esc((r.standings.find(s => s.id === m) || {}).name || '?')).join(', ')).join(' · ')}${sub ? ' · ' + sub : ''}</span></div>`;
  }
  // the team a player is on, for a coloured tag next to their name
  const tagHTML = (T, pubId) => {
    const t = T && T.list && T.list.find(x => x.members.includes(pubId));
    return t ? `<span class="tm-badge" style="--tc:${t.color}" title="${esc(t.name)}">${t.emoji}</span>` : '';
  };
  return { settingsHTML, teamsHTML, boardHTML, bind, socketSend, resultsHTML, champHTML, tagHTML };
})();

// The host's "Play with bots" panel, shared by the games whose bots run on lib/botkit.js.
// info: the view's botInfo { n, skill, max, room, allowed, editable }
window.BotsUI = (() => {
  const SK = [['easy', '😊 Easy'], ['normal', '😐 Normal'], ['hard', '😈 Hard']];
  function html(info, isHost, note = 'Bots play along and fill the room. They never count toward the Hall of Fame. Tap × on a bot to remove it.') {
    if (!info || !info.allowed) return '';
    const name = { easy: 'easy', normal: 'normal', hard: 'hard' }[info.skill];
    if (!isHost) return info.n ? `<p class="muted small bt-line">🤖 ${info.n} bot${info.n > 1 ? 's' : ''} playing (${name}).</p>` : '';
    const room = info.max - info.room, off = !info.editable;
    return `<div class="bt-box"><h3>🤖 Play with bots <small class="muted">${info.n} in the room</small></h3>
      <div class="bt-btns"><button type="button" class="btn" data-bots="1" ${room < 1 || off ? 'disabled' : ''}>+1 bot</button><button type="button" class="btn" data-bots="5" ${room < 1 || off ? 'disabled' : ''}>+5</button>
      <button type="button" class="btn" data-bots="${Math.max(1, room)}" ${room < 1 || off ? 'disabled' : ''}>Fill to ${info.max}</button><button type="button" class="btn" data-bots="clear" ${info.n && !off ? '' : 'disabled'}>Remove all</button></div>
      <div class="seg rc-seg">${SK.map(([k, l]) => `<button type="button" data-botskill="${k}" class="${info.skill === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="muted small">${off ? 'You can add or remove bots between games. ' : ''}${note}</p></div>`;
  }
  function bind(root, socket) {
    root.querySelectorAll('[data-bots]').forEach(b => b.onclick = () => socket.emit('bots', b.dataset.bots === 'clear' ? { clear: true } : { add: +b.dataset.bots }));
    root.querySelectorAll('[data-botskill]').forEach(b => b.onclick = () => socket.emit('bots', { skill: b.dataset.botskill }));
  }
  // fills el (if it is on the page) and keeps it current
  function mount(el, info, isHost, socket) {
    if (!el) return;
    const k = JSON.stringify([info, isHost]);
    if (el.dataset.k === k) return;
    el.dataset.k = k; el.innerHTML = html(info, isHost); bind(el, socket);
  }
  return { html, bind, mount };
})();
