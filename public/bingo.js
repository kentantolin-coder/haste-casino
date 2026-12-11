// Bingo Hall client: your card, the caller, the BINGO button, and who's close.
const LET = 'BINGO';
const letterOf = n => LET[Math.floor((n - 1) / 15)];
const SPEED_NAME = { fast: 'Fast · 3s', normal: 'Normal · 5s', slow: 'Relaxed · 7.5s' };
let S = null, stageKey = '', lastCalled = 0, marks = new Set(), markKey = '';
let autoMark = localStorage.bingoAuto !== '0', voice = localStorage.bingoVoice !== '0';

const sfx = {
  ball: () => { Party.tone(660, 0.08, 'triangle', 0.07); Party.tone(990, 0.12, 'triangle', 0.06, 0.07); },
  daub: () => Party.tone(320 + Math.random() * 60, 0.06, 'square', 0.04),
  bingo: () => [523, 659, 784, 1047].forEach((f, i) => Party.tone(f, 0.18, 'square', 0.06, i * 0.07)),
  nope: () => Party.tone(140, 0.3, 'sawtooth', 0.07),
  near: () => Party.tone(1200, 0.05, 'sine', 0.05),
};
function say(text) {
  if (!voice || Party.muted || !window.speechSynthesis) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; u.pitch = S?.settings.dealer === 'raprap' ? 0.85 : 1.15; speechSynthesis.speak(u); } catch {}
}
$('voiceBtn').onclick = () => { voice = !voice; localStorage.bingoVoice = voice ? '1' : '0'; $('voiceBtn').classList.toggle('off', !voice); Party.toast(voice ? 'Caller voice on' : 'Caller voice off'); };
$('voiceBtn').classList.toggle('off', !voice);

const ballHTML = (n, cls = '') => n ? `<span class="bg-ball l-${letterOf(n)} ${cls}"><small>${letterOf(n)}</small>${n}</span>` : '<span class="bg-ball empty"></span>';
// A small 5x5 picture of the pattern.
function patternHTML(v, key, cls = '') {
  const cells = new Set(v.masks[key][key === 'line' ? 10 : 0]);
  return `<span class="bg-pat ${cls}">${[...Array(25).keys()].map(i => `<i class="${cells.has(i) ? 'on' : ''}${i === 12 ? ' free' : ''}"></i>`).join('')}</span>`;
}

function onState(v, prev) {
  S = v;
  const se = v.series;
  $('bgRound').textContent = se ? `Round ${se.game}/${se.rounds}` : 'Lobby';
  // marks are per card and round
  const mk = v.me.card.join(',') + '|' + (se ? se.game : 0);
  if (mk !== markKey) { markKey = mk; marks = new Set(JSON.parse(sessionStorage['bgm:' + mk] || '[]')); }
  const key = v.phase + '|' + (se ? se.game : 0);
  // new ball
  const n = v.called[v.called.length - 1];
  if (v.phase === 'playing' && v.called.length > lastCalled && n) {
    if (prev && prev.called.length < v.called.length) { sfx.ball(); say(`${letterOf(n)}. ${n}.`); }
    if (autoMark) { const i = v.me.card.indexOf(n); if (i >= 0) mark(i, true); }
  }
  lastCalled = v.phase === 'playing' ? v.called.length : 0;
  if (prev && prev.phase === 'playing' && v.phase !== 'playing' && v.roundResult?.winners.length) sfx.bingo();
  if (prev && prev.phase !== 'final' && v.phase === 'final') {
    const w = v.result.standings[0];
    const ok = v.result.winners.length;
    Party.announce({ small: 'Bingo Hall champion', name: ok ? v.result.standings.filter(s => s.place === 1).map(s => s.name).join(' & ') : '', sub: ok ? `${w.score} round win${w.score === 1 ? '' : 's'}` : '', mine: v.result.winners.includes(v.me.id) });
  }
  if (key !== stageKey) { stageKey = key; render(); } else update();
  Dealer.update(v);
}

function mark(i, quiet) {
  if (i === 12) return;
  if (marks.has(i)) { if (quiet) return; marks.delete(i); } else { marks.add(i); if (!quiet) sfx.daub(); }
  sessionStorage['bgm:' + markKey] = JSON.stringify([...marks]);
  const el = document.querySelector(`.bg-card [data-i="${i}"]`);
  if (el) el.classList.toggle('daub', marks.has(i));
}

// ----- rendering -----
function render() {
  const v = S, st = $('stage');
  if (v.phase === 'lobby') st.innerHTML = lobbyHTML(v);
  else if (v.phase === 'final') st.innerHTML = finalHTML(v);
  else st.innerHTML = hallHTML(v);
  const d = $('dealerSpot'); if (d) { Dealer.el = null; Dealer.type = null; Dealer.mount(d); Dealer.update(v); }
  bind();
  update();
}
function cardHTML(v) {
  const called = new Set(v.called);
  return `<div class="bg-card ${v.me.playing || v.phase === 'lobby' ? '' : 'idle'}">
    <div class="bg-head">${[...LET].map(l => `<b class="l-${l}">${l}</b>`).join('')}</div>
    <div class="bg-grid">${v.me.card.map((n, i) => `<button class="bg-cell ${i === 12 ? 'free daub' : ''} ${marks.has(i) ? 'daub' : ''} ${called.has(n) ? 'called' : ''}" data-i="${i}">${i === 12 ? '★<small>FREE</small>' : n}</button>`).join('')}</div>
  </div>`;
}
function hallHTML(v) {
  const se = v.series, pat = v.patterns[v.pattern];
  return `<div class="bg-hall">
    <section class="bg-caller glass">
      <div class="bg-dealer" id="dealerSpot"></div>
      <div class="bg-now"><div class="bg-ring" id="bgRing"></div><div id="bgBig"></div></div>
      <div class="bg-count" id="bgCount"></div>
      <div class="bg-recent" id="bgRecent"></div>
      <div class="bg-pattern">${patternHTML(v, v.pattern, 'big')}<div><small>Round ${se.game} of ${se.rounds}</small><b>${esc(pat.name)}</b><span>${esc(pat.desc)}</span></div></div>
    </section>
    <section class="bg-center">
      <div id="bgBanner"></div>
      ${cardHTML(v)}
      <button class="bg-shout" id="bingoBtn">BINGO!</button>
      <label class="bg-auto"><input type="checkbox" id="autoMark" ${autoMark ? 'checked' : ''}> Mark my card for me</label>
    </section>
    <section class="bg-side glass">
      <h3>Who's close</h3>
      <div class="bg-close" id="bgClose"></div>
      <h3>Called <span id="bgCalledN"></span></h3>
      <div class="bg-board" id="bgBoard"></div>
    </section>
  </div>`;
}
function update() {
  const v = S; if (!v) return;
  if (v.phase === 'lobby') { const el = $('bgPlayers'); if (el) el.innerHTML = chipsHTML(v); const nn = $('bgN'); if (nn) nn.textContent = v.players.length; const s = $('bgSet'); if (s) { s.outerHTML = settingsHTML(v); bind(); } const c = $('bgCardWrap'); if (c) { c.innerHTML = cardHTML(v); bind(); } return; }
  if (v.phase === 'final') return;
  const called = new Set(v.called), last = v.called[v.called.length - 1];
  const big = $('bgBig');
  if (big && big.dataset.n !== String(last || 0)) { big.dataset.n = last || 0; big.innerHTML = last ? ballHTML(last, 'huge pop') : `<span class="bg-ball huge empty">${v.phase === 'playing' ? 'Eyes down' : ''}</span>`; }
  $('bgCount').innerHTML = `Ball <b>${v.called.length}</b> of 75`;
  $('bgRecent').innerHTML = v.called.slice(-6, -1).reverse().map(n => ballHTML(n, 'sm')).join('');
  document.querySelectorAll('.bg-card .bg-cell').forEach(el => { const i = +el.dataset.i; el.classList.toggle('called', called.has(v.me.card[i])); });
  // who's close: the fewest balls needed first
  const rows = v.players.filter(p => p.playing).sort((a, b) => (a.claimed ? -1 : 0) - (b.claimed ? -1 : 0) || (a.need ?? 99) - (b.need ?? 99) || b.wins - a.wins).slice(0, 12);
  $('bgClose').innerHTML = rows.map(p => `<div class="bg-row ${p.id === v.me.id ? 'me' : ''} ${p.need === 1 ? 'hot' : ''}">${avatar(p)}<b>${esc(p.name)}</b>
    <span>${p.claimed ? '<em class="yes">BINGO!</em>' : p.need === 0 ? '<em class="yes">has it!</em>' : p.need === 1 ? '<em>needs 1</em>' : p.need != null ? `needs ${p.need}` : ''}</span>${p.wins ? `<i class="w">🏆${p.wins}</i>` : ''}</div>`).join('');
  $('bgCalledN').textContent = `(${v.called.length})`;
  $('bgBoard').innerHTML = [...LET].map((l, c) => `<div class="bg-brow l-${l}"><b>${l}</b>${Array.from({ length: 15 }, (_, k) => c * 15 + k + 1).map(n => `<i class="${called.has(n) ? 'on' : ''} ${n === last ? 'last' : ''}">${n}</i>`).join('')}</div>`).join('');
  // the BINGO button and the banner
  const btn = $('bingoBtn'), me = v.me;
  if (btn) {
    btn.disabled = v.phase !== 'playing' || !me.playing || me.claimed || me.lock > 0;
    btn.textContent = me.claimed ? 'Claimed!' : me.lock ? `Wait ${me.lock}…` : 'BINGO!';
    const mine = v.players.find(p => p.id === me.id);
    btn.classList.toggle('ready', !!mine && mine.need === 0 && !me.claimed);
  }
  const ban = $('bgBanner');
  if (v.phase === 'break' && v.roundResult) {
    const rr = v.roundResult, names = v.players.filter(p => rr.winners.includes(p.id)).map(p => p.name);
    ban.innerHTML = `<div class="bg-banner">${rr.winners.length ? `🎉 <b>${esc(names.join(' & '))}</b> won round ${rr.game} on ball ${rr.balls}` : 'No bingo this round'}
      <small>Round ${rr.game + 1} starts in <b id="bgNext"></b> with a fresh card${v.isHost ? ' · <button class="btn" id="nextNow">Start now</button>' : ''}</small></div>`;
    if ($('nextNow')) $('nextNow').onclick = () => Party.emit('host:start');
  } else if (v.claimUntil) ban.innerHTML = '<div class="bg-banner hot">📣 BINGO called! Checking cards… shout now if you have it too!</div>';
  else if (!me.playing) ban.innerHTML = '<div class="bg-banner">You joined mid-round. You\'ll get a card for the next round.</div>';
  else ban.innerHTML = '';
}
function chipsHTML(v) {
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === v.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${v.isHost && p.id !== v.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function settingsHTML(v) {
  const s = v.settings, dis = v.isHost ? '' : 'disabled';
  return `<div class="bg-set" id="bgSet">
    <h3>Pattern to win</h3>
    <div class="bg-pats">${Object.entries(v.patterns).map(([k, p]) => `<button class="bg-patbtn ${s.pattern === k ? 'on' : ''}" data-set="pattern" data-val="${k}" ${dis}>${patternHTML(v, k)}<b>${esc(p.name)}</b></button>`).join('')}</div>
    <p class="muted small">${s.pattern === 'line' && s.rounds > 1 ? 'Rounds get harder: line, four corners, big X, frame, then blackout.' : esc(v.patterns[s.pattern].desc)}</p>
    <h3>Caller speed</h3><div class="seg rc-seg">${Object.keys(SPEED_NAME).map(k => `<button data-set="speed" data-val="${k}" class="${s.speed === k ? 'on' : ''}" ${dis}>${SPEED_NAME[k]}</button>`).join('')}</div>
    <h3>Rounds</h3><div class="seg rc-seg">${[1, 2, 3, 4, 5].map(n => `<button data-set="rounds" data-val="${n}" class="${s.rounds === n ? 'on' : ''}" ${dis}>${n}</button>`).join('')}</div>
    <h3>Caller</h3><div class="seg rc-seg">${['lyra', 'raprap'].map(k => `<button data-set="dealer" data-val="${k}" class="${s.dealer === k ? 'on' : ''}" ${dis}>${k === 'lyra' ? 'Lyra' : 'Raprap'}</button>`).join('')}</div>
    ${v.isHost ? '' : '<p class="muted small">The host picks these.</p>'}
  </div>`;
}
function lobbyHTML(v) {
  return `<div class="bg-lobby">
    <div class="glass bg-lobby-main">
      <h2>🎱 Bingo Hall</h2>
      <ul class="rc-how">
        <li>Everyone gets their own card. The caller draws a ball every few seconds.</li>
        <li>Tap a number on your card when it's called (or let the game mark it for you).</li>
        <li>Complete the pattern and hit <b>BINGO!</b> first. A wrong shout locks you out for 2 balls.</li>
        <li>Players who complete it on the same ball share the win. Most round wins is the champion.</li>
      </ul>
      <h3>Your card</h3>
      <div id="bgCardWrap">${cardHTML(v)}</div>
      <button class="btn" id="newCard">🔄 Get a different card</button>
    </div>
    <div class="glass bg-lobby-side">
      ${Party.inviteHTML()}
      <div class="qz-pcount"><b id="bgN">${v.players.length}</b> / ${v.settings.maxPlayers} players</div>
      <div class="qz-chips" id="bgPlayers">${chipsHTML(v)}</div>
      <div id="botsBox"></div>
      ${settingsHTML(v)}
      ${v.isHost ? '<button class="btn primary wide shine" id="startBtn">🎱 Start the game</button>' : '<p class="muted">Waiting for the host to start…</p>'}
    </div>
  </div>`;
}
function finalHTML(v) {
  const r = v.result, st = r.standings, badges = v.badges || {}, mine = st.find(s => s.id === v.me.id), b = mine && badges[mine.id];
  const won = r.winners.includes(v.me.id);
  const champ = r.winners.length ? `<div class="qz-champ"><div class="crown">👑</div><small>Bingo Hall champion${r.winners.length > 1 ? 's' : ''}</small><h2>${esc(st.filter(s => s.place === 1).map(s => s.name).join(' & '))}</h2><span>${st[0].score} round win${st[0].score === 1 ? '' : 's'}</span></div>` : '<div class="qz-champ none"><h2>No winner this time</h2></div>';
  return `<div class="qz-final">
    ${champ}
    ${Party.podiumHTML(st.slice(0, 3), x => `${x.score} win${x.score === 1 ? '' : 's'}`)}
    ${mine ? `<div class="qz-mine big ${won ? 'won' : ''}">${won ? '<div class="qz-youwon">🏆 You won Bingo Hall!</div>' : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${mine.score} round win${mine.score === 1 ? '' : 's'}${b ? ' · ' + titleChip(b) : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${v.isHost ? '<button class="btn primary shine" id="startBtn">🎱 Play again</button>' : '<p class="muted">Waiting for the host to start a new game…</p>'}</div>
    ${v.isHost ? `<div class="glass rc-host-set">${settingsHTML(v)}<div id="botsBox"></div></div>` : ''}
    <div class="glass qz-results"><h3>Standings</h3><table class="qz-table"><thead><tr><th>#</th><th>Player</th><th>Round wins</th></tr></thead><tbody>
      ${st.map(x => `<tr class="${x.id === v.me.id ? 'me' : ''}"><td>${x.place <= 3 && x.score > 0 ? MEDAL[x.place - 1] : x.place}</td><td>${avatar(x)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td><td>${x.score}</td></tr>`).join('')}
      </tbody></table>
      <p class="muted small">${v.counted ? 'Wins and podiums are saved to the Bingo Hall of Fame.' : 'Play with 2 or more players to count toward the Hall of Fame.'} <a href="/leaderboard#bingo" target="_blank">🏆 Hall of Fame</a></p></div>
  </div>`;
}
function bind() {
  const st = $('stage');
  st.querySelectorAll('.bg-card .bg-cell').forEach(el => el.onclick = () => { if (S.phase === 'playing') mark(+el.dataset.i); });
  st.querySelectorAll('[data-set]').forEach(b => b.onclick = () => Party.emit('bingo:settings', { [b.dataset.set]: b.dataset.val }));
  if ($('startBtn')) $('startBtn').onclick = () => Party.emit('host:start');
  if ($('newCard')) $('newCard').onclick = () => { Party.emit('bingo:card'); sfx.daub(); };
  if ($('bingoBtn')) $('bingoBtn').onclick = shout;
  if ($('autoMark')) $('autoMark').onchange = e => {
    autoMark = e.target.checked; localStorage.bingoAuto = autoMark ? '1' : '0';
    if (autoMark) S.me.card.forEach((n, i) => { if (S.called.includes(n)) mark(i, true); });
  };
}
function shout() {
  const mine = S.players.find(p => p.id === S.me.id);
  if (mine && mine.need === 0) sfx.bingo(); else sfx.nope();
  Party.emit('bingo:claim');
}
addEventListener('keydown', e => {
  if (e.target.closest('input,textarea')) return;
  if ((e.key === 'b' || e.key === 'B' || e.key === 'Enter') && S?.phase === 'playing') { e.preventDefault(); shout(); }
});
// Countdown ring to the next ball, and the break timer.
setInterval(() => {
  if (!S) return;
  const now = Party.now();
  const ring = $('bgRing');
  if (ring && S.phase === 'playing' && S.nextAt && !S.claimUntil) {
    const total = { fast: 3000, normal: 5000, slow: 7500 }[S.settings.speed], left = Math.max(0, S.nextAt - now);
    ring.style.setProperty('--p', (1 - Math.min(1, left / total)).toFixed(3));
  }
  const nx = $('bgNext'); if (nx && S.nextAt) nx.textContent = Math.max(0, Math.ceil((S.nextAt - now) / 1000)) + 's';
}, 100);

Party.kickHandler();
Party.boot({ name: 'Bingo Hall', emblem: '🎱', stage: () => $('stage'), onState: (v, p) => { onState(v, p); BotsUI.mount($('botsBox'), v.botInfo, v.isHost, Party.socket); } });
