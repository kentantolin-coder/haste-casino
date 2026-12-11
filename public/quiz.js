// Quiz Battle client: host editor + presenter, and the player answer screen.
const $ = id => document.getElementById(id);
const gameId = decodeURIComponent(location.pathname.split('/').pop());
const pid = localStorage.feltId || (localStorage.feltId = crypto.randomUUID());
const joinedKey = 'quizJoined:' + gameId;
const DRAFT_KEY = 'hasteQuizDraft';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString();
const LETTERS = ['A', 'B', 'C', 'D'];
const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const hue = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const initials = n => { n = String(n).trim(); return n.startsWith('🤖') ? '🤖' : n.split(/\s+/).map(w => Array.from(w)[0] || '').slice(0, 2).join('').toUpperCase() || '?'; };

let socket = null;
let S = null;            // latest state
let offset = 0;          // server clock - local clock
let stageKey = '';
let joinError = '';

// ---------- sound ----------
let muted = localStorage.hasteMuted === '1';
let actx = null;
function tone(freq, dur = 0.12, type = 'sine', vol = 0.12, delay = 0) {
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
  tick: () => tone(1200, 0.05, 'square', 0.04),
  lock: () => { tone(520, 0.08, 'triangle'); tone(780, 0.12, 'triangle', 0.1, 0.07); },
  right: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, 'triangle', 0.12, i * 0.08)),
  wrong: () => { tone(220, 0.25, 'sawtooth', 0.07); tone(180, 0.3, 'sawtooth', 0.07, 0.15); },
  intro: () => [392, 523, 659].forEach((f, i) => tone(f, 0.16, 'triangle', 0.1, i * 0.1)),
  join: () => tone(880, 0.08, 'sine', 0.06),
  fanfare: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.22, 'triangle', 0.12, i * 0.13)),
};
function setSoundBtn() { $('soundBtn').textContent = muted ? '🔇' : '🔊'; }
$('soundBtn').onclick = () => { muted = !muted; localStorage.hasteMuted = muted ? '1' : '0'; setSoundBtn(); };
setSoundBtn();

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2600);
}
const inviteLink = () => `${location.origin}/game/${gameId}`;
async function copyInvite() {
  try { await navigator.clipboard.writeText(inviteLink()); toast('Invite link copied'); }
  catch { prompt('Copy this link', inviteLink()); }
}
$('copyLink').onclick = copyInvite;

// ---------- joining ----------
async function boot() {
  let info;
  try { const r = await fetch(`/api/quiz/${encodeURIComponent(gameId)}/info?p=${encodeURIComponent(pid)}`); if (!r.ok) throw 0; info = await r.json(); }
  catch { $('stage').innerHTML = `<div class="qz-card qz-center"><h1>Quiz not found</h1><p class="muted">The link may be wrong, or the server restarted.</p><a class="btn primary" href="/">Back to the lobby</a></div>`; return; }
  $('qzTitle').textContent = info.title;
  if (info.isHost || info.joined || localStorage[joinedKey]) connect(localStorage.feltName || '');
  else showJoin(info);
}
function showJoin(info, err = '') {
  $('stage').innerHTML = `<form class="qz-card qz-join" id="joinForm">
    <div class="qz-emblem">?</div>
    <h1>${esc(info.title)}</h1>
    <p class="muted">${info.count}/${info.max} players joined${info.phase !== 'lobby' && info.phase !== 'final' ? ' · game in progress, you can still jump in' : ''}</p>
    <label>Your nickname <input id="nick" maxlength="16" required autocomplete="off" placeholder="e.g. Sam" value="${esc(localStorage.feltName || '')}"></label>
    ${err ? `<p class="qz-err">${esc(err)}</p>` : ''}
    <button class="btn primary wide shine">⚡ Join quiz</button></form>`;
  $('nick').focus();
  $('joinForm').onsubmit = e => {
    e.preventDefault();
    const n = $('nick').value.trim();
    if (!n) return;
    localStorage.feltName = n;
    localStorage[joinedKey] = '1';
    connect(n);
  };
}
function connect(name) {
  if (socket) { socket.emit('setName', name); return; }
  socket = io();
  socket.on('connect', () => socket.emit('join', { gameId, playerId: pid, name }));
  socket.on('notfound', () => { $('stage').innerHTML = `<div class="qz-card qz-center"><h1>Quiz not found</h1><a class="btn primary" href="/">Back to the lobby</a></div>`; });
  socket.on('toast', msg => { if (/full|removed/i.test(msg)) { joinError = msg; delete localStorage[joinedKey]; } toast(msg); });
  socket.on('state', v => { offset = v.serverTime - Date.now(); render(v); BotsUI.mount($('botsBox'), v.botInfo, v.isHost, socket); });
}
const now = () => Date.now() + offset;

// ---------- render ----------
function render(v) {
  const prev = S; S = v;
  $('qzTitle').textContent = v.title;
  $('qzCount').textContent = `👥 ${v.playerCount}/${v.maxPlayers}`;
  const showProg = v.qi >= 0 && v.phase !== 'lobby' && v.phase !== 'final';
  $('qzProgress').classList.toggle('hidden', !showProg);
  if (showProg) $('qzProgress').textContent = `Q ${v.qi + 1}/${v.total}`;
  document.body.classList.toggle('qz-is-host', v.isHost);

  if (!v.isHost && !v.me) {
    stageKey = 'nojoin';
    showJoin({ title: v.title, count: v.playerCount, max: v.maxPlayers, phase: v.phase }, joinError);
    $('hostbar').classList.add('hidden');
    return;
  }
  const key = `${v.phase}|${v.round}|${v.isHost}`;
  if (key !== stageKey) {
    stageKey = key;
    enterPhase(v, prev);
  } else updatePhase(v, prev);
  renderHostbar(v);
}

function enterPhase(v, prev) {
  const st = $('stage');
  st.className = 'qz-stage phase-' + v.phase;
  if (v.phase === 'lobby') {
    if (v.isHost) { mountEditor(v); updateLobbySide(v); }
    else { st.innerHTML = playerLobbyHTML(v); TeamsUI.bind(st, sendTeam); }
    return;
  }
  editorMounted = false;
  if (v.phase === 'intro') { st.innerHTML = introHTML(v); sfx.intro(); }
  else if (v.phase === 'question') { st.innerHTML = questionHTML(v); bindAnswers(); }
  else if (v.phase === 'reveal') { st.innerHTML = questionHTML(v); playResult(v); }
  else if (v.phase === 'board') { st.innerHTML = boardHTML(v); countUp(); }
  else if (v.phase === 'final') {
    st.innerHTML = v.result ? finalHTML(v) : '';
    if (v.result && prev && prev.phase !== 'final' && prev.phase !== 'lobby') announce(v);
  }
}

function updatePhase(v, prev) {
  if (v.phase === 'lobby') {
    if (v.isHost) updateLobbySide(v);
    else {
      const el = $('lobbyPlayers'); if (el) el.innerHTML = playerChips(v, false); const c = $('lobbyCount'); if (c) c.textContent = v.playerCount;
      const t = $('lobbyTeams'), k = JSON.stringify(v.teams);
      if (t && t.dataset.k !== k && !(document.activeElement && document.activeElement.matches('.tm-name'))) { t.dataset.k = k; t.innerHTML = TeamsUI.teamsHTML(v.teams); TeamsUI.bind(t, sendTeam); }
    }
    if (prev && v.playerCount > prev.playerCount) sfx.join();
  } else if (v.phase === 'question') {
    const c = $('answeredN'); if (c) c.textContent = v.answered;
    const t = $('answeredOf'); if (t) t.textContent = v.playerCount;
    if (!prev?.me?.answer && v.me?.answer) { const a = $('answers'); if (a) { a.outerHTML = answersHTML(v); bindAnswers(); } }
  } else if (v.phase === 'final' && v.isHost) {
    const e = $('finalProblem'); if (e) e.textContent = v.edit?.problem || '';
  }
}

// ---------- shared pieces ----------
function imgHTML(q, cls = '') {
  return q.image ? `<div class="qz-img ${cls} ${q.blur ? 'blurred' : ''}"><img src="${esc(q.image)}" alt="">${q.blur ? '<span class="qz-blur-tag">🔍 Guess the picture</span>' : ''}</div>` : '';
}
// At the reveal: flip the question picture over to the answer picture, or un-blur it, and show the note.
function revealImgHTML(v) {
  const q = v.question, rv = v.reveal;
  const note = rv.text ? `<div class="qz-reveal-note">💡 ${esc(rv.text)}</div>` : '';
  if (rv.image) {
    return `<div class="qz-flip ${q.image ? '' : 'solo'}">
      ${q.image ? `<div class="qz-img qz-front"><img src="${esc(q.image)}" alt=""></div>` : ''}
      <div class="qz-img qz-back"><img src="${esc(rv.image)}" alt=""><span class="qz-ans-tag">✓ Answer</span></div></div>${note}`;
  }
  if (q.image && q.blur) return `<div class="qz-img unblur"><img src="${esc(q.image)}" alt=""></div>${note}`;
  return imgHTML(q) + note;
}
function headHTML(v, extra = '') {
  const q = v.question;
  return `<div class="qz-head"><span class="qz-num">Question ${v.qi + 1} <i>of ${v.total}</i></span>
    ${q.points === 2 ? '<span class="qz-badge double">⚡ Double points</span>' : q.points === 0 ? '<span class="qz-badge">No points</span>' : ''}
    ${extra}</div>`;
}
function playerChips(v, removable) {
  if (!v.players.length) return '<p class="muted qz-wait-note">Nobody yet. Send the invite link!</p>';
  return v.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === S?.me?.id ? 'me' : ''}" style="--h:${hue(p.name)}">
    <i>${esc(initials(p.name))}</i>${esc(p.name)}${removable ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}

// ---------- player lobby ----------
function playerLobbyHTML(v) {
  return `<div class="qz-card qz-center qz-lobby-player">
    <div class="qz-emblem pulse">✓</div>
    <h1>You're in, ${esc(v.me.name)}!</h1>
    <p class="muted">Waiting for ${esc(v.hostName)} to start the quiz…</p>
    <button class="btn ghost small" id="renameBtn">✏️ Change nickname</button>
    <h3 class="qz-sub"><span id="lobbyCount">${v.playerCount}</span> players</h3>
    <div class="qz-chips" id="lobbyPlayers">${playerChips(v, false)}</div>
    <div id="lobbyTeams">${TeamsUI.teamsHTML(v.teams)}</div>
  </div>`;
}
// team picker in the lobby; the host also sees the team-mode switches
const sendTeam = (a, val) => TeamsUI.socketSend(socket)(a, val);
function teamsLobbyHTML(v) {
  return (v.isHost ? TeamsUI.settingsHTML(v.teams, true, { note: "A team's score is the average of its members' scores, so a big team has no edge. Needs 4+ players." }) : '')
    + TeamsUI.teamsHTML(v.teams, { editable: !v.isHost });
}
document.addEventListener('click', e => {
  if (e.target.closest('#renameBtn')) {
    const n = prompt('New nickname', S?.me?.name || '');
    if (n && n.trim()) { localStorage.feltName = n.trim().slice(0, 16); socket.emit('setName', n.trim()); }
  }
  const k = e.target.closest('[data-kick]');
  if (k && S?.isHost) {
    const p = S.players.find(x => x.id === k.dataset.kick);
    if (p && confirm(`Remove ${p.name} from the quiz?`)) socket.emit('host:kick', p.id);
  }
});

// ---------- intro ----------
function introHTML(v) {
  const q = v.question;
  const dur = Math.max(0, (v.nextAt || now()) - now());
  return `<div class="qz-play intro">
    ${headHTML(v)}
    <h1 class="qz-text big">${esc(q.text)}</h1>
    ${imgHTML(q, 'intro-img')}
    <div class="qz-ready"><div class="qz-ready-bar" style="animation-duration:${dur}ms"></div><span>${q.type === 'type' ? 'Get ready to type…' : 'Get ready…'}</span></div>
  </div>`;
}

// ---------- question / reveal ----------
function timerHTML(v) {
  if (v.phase !== 'question') return '';
  return `<div class="qz-timer" data-start="${v.question.start}" data-deadline="${v.question.deadline}">
    <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" class="trk"/><circle cx="22" cy="22" r="19" class="prog"/></svg><b>${v.question.time}</b></div>`;
}
function questionHTML(v) {
  const q = v.question;
  const answeredInfo = v.phase === 'question'
    ? `<span class="qz-answered"><b id="answeredN">${v.answered}</b>/<span id="answeredOf">${v.playerCount}</span> answered</span>` : '';
  return `<div class="qz-play ${v.phase}">
    ${headHTML(v, answeredInfo + timerHTML(v))}
    <h1 class="qz-text">${esc(q.text)}</h1>
    ${v.phase === 'reveal' ? revealImgHTML(v) : imgHTML(q)}
    ${answersHTML(v)}
    ${v.phase === 'reveal' ? resultHTML(v) : ''}
  </div>`;
}
function answersHTML(v) {
  const q = v.question, me = v.me, mine = me?.answer, rv = v.reveal;
  const canAnswer = v.phase === 'question' && me && !mine;
  if (q.type === 'type') {
    if (v.phase === 'reveal') {
      const total = rv.typed.reduce((n, t) => n + t.n, 0) || 1;
      return `<div class="qz-answers typed" id="answers">
        <div class="qz-accept">✓ ${rv.accept.map(esc).join(' <i>or</i> ')}</div>
        <div class="qz-typed">${rv.typed.map(t => `<div class="qz-trow ${t.correct ? 'ok' : 'no'}"><span>${esc(t.text)}</span><em style="--w:${(t.n / total) * 100}%"></em><b>${t.n}</b></div>`).join('') || '<p class="muted">Nobody answered</p>'}</div>
      </div>`;
    }
    if (canAnswer) return `<form class="qz-answers typed" id="answers"><input id="typed" maxlength="60" autocomplete="off" placeholder="Type your answer…" enterkeyhint="send"><button class="btn primary">Submit</button></form>`;
    if (mine) return `<div class="qz-answers typed" id="answers"><div class="qz-locked">🔒 You answered <b>“${esc(mine.text)}”</b><small>Waiting for everyone…</small></div></div>`;
    return `<div class="qz-answers typed" id="answers"><div class="qz-locked">${v.isHost ? '⌨️ Players are typing their answers…' : 'Answers are being typed…'}</div></div>`;
  }
  const opts = q.options.map((o, i) => [o, i]).filter(([o]) => o);
  const max = rv ? Math.max(1, ...rv.counts) : 1;
  return `<div class="qz-answers n${opts.length} ${q.type}" id="answers">${opts.map(([o, i]) => {
    const isRight = rv && rv.correct.includes(i);
    const cls = [
      'qz-opt', 'c' + i,
      mine && mine.choice === i ? 'chosen' : '', mine && mine.choice !== i ? 'dim' : '',
      rv ? (isRight ? 'right' : 'wrong') : '',
    ].join(' ');
    return `<button class="${cls}" data-choice="${i}" ${canAnswer ? '' : 'disabled'}>
      <span class="L">${q.type === 'tf' ? (i === 0 ? '✓' : '✗') : LETTERS[i]}</span><span class="T">${esc(o)}</span>
      ${rv ? `<span class="cnt"><em style="--w:${(rv.counts[i] / max) * 100}%"></em><b>${rv.counts[i]}</b></span>` : ''}
      ${rv && isRight ? '<span class="mark">✓</span>' : ''}
    </button>`;
  }).join('')}</div>${mine && v.phase === 'question' ? '<p class="qz-locknote">🔒 Locked in! Waiting for everyone…</p>' : ''}`;
}
function bindAnswers() {
  document.querySelectorAll('#answers .qz-opt:not([disabled])').forEach(b => b.onclick = () => {
    socket.emit('quiz:answer', { choice: Number(b.dataset.choice) });
    b.classList.add('chosen', 'pressed');
    document.querySelectorAll('#answers .qz-opt').forEach(x => { x.disabled = true; if (x !== b) x.classList.add('dim'); });
    sfx.lock();
  });
  const f = $('answers');
  if (f && f.tagName === 'FORM') {
    $('typed').focus();
    f.onsubmit = e => { e.preventDefault(); const t = $('typed').value.trim(); if (!t) return; socket.emit('quiz:answer', { text: t }); f.querySelector('button').disabled = true; sfx.lock(); };
  }
}
function resultHTML(v) {
  const rv = v.reveal;
  if (v.isHost) {
    return `<div class="qz-result host"><b>${rv.right}</b> of ${v.playerCount} got it right${rv.noAnswer ? ` · ${rv.noAnswer} didn't answer` : ''}</div>`;
  }
  const me = v.me, a = me.answer;
  if (!a) return `<div class="qz-result none"><span class="big">⏰ Time's up!</span><small>You didn't answer. Streak lost.</small></div>`;
  if (a.correct) {
    return `<div class="qz-result ok"><span class="big">Correct! <b>+${fmt(a.points)}</b></span>
      <small>${me.streak > 1 ? `🔥 Streak ${me.streak}${a.bonus ? ` (+${a.bonus} bonus)` : ''} · ` : ''}You're ${ord(me.rank)}</small></div>`;
  }
  return `<div class="qz-result no"><span class="big">Not quite</span><small>${me.prevRank && me.streak === 0 ? 'Streak lost · ' : ''}You're ${ord(me.rank)}</small></div>`;
}
function playResult(v) {
  if (v.isHost) { sfx.right(); return; }
  const a = v.me?.answer;
  if (a && a.correct) { sfx.right(); burst(); } else sfx.wrong();
}

// ---------- scoreboard ----------
function boardHTML(v) {
  const me = v.me;
  const rows = v.board.map(r => {
    const move = r.prevRank && r.prevRank !== r.rank ? (r.prevRank > r.rank ? `<span class="up">▲${r.prevRank - r.rank}</span>` : `<span class="down">▼${r.rank - r.prevRank}</span>`) : '';
    const top = v.board[0].score || 1;
    return `<div class="qz-brow ${r.id === S?.me?.id ? 'me' : ''}" style="--w:${Math.max(6, (r.score / top) * 100)}%;--h:${hue(r.name)}">
      <span class="rk">${r.rank}</span><i class="av">${esc(initials(r.name))}</i><span class="qz-nm">${esc(r.name)} ${r.streak > 1 ? `<em class="fire">🔥${r.streak}</em>` : ''}</span>
      ${move}<span class="gain">${r.last ? '+' + fmt(r.last) : ''}</span><b class="sc" data-from="${r.score - r.last}" data-to="${r.score}">${fmt(r.score - r.last)}</b></div>`;
  }).join('');
  let mine = '';
  if (me) {
    mine = `<div class="qz-mine">You're <b>${ord(me.rank)}</b> with <b>${fmt(me.score)}</b> points${me.behind ? ` · <span>${fmt(me.behind.by)} behind ${esc(me.behind.name)}</span>` : me.rank === 1 ? ' · 👑 in the lead!' : ''}</div>`;
  }
  const teams = v.tscore ? `<div class="glass qz-tboard"><h3>🤝 Teams <small class="muted">(average score)</small></h3>${TeamsUI.boardHTML(v.teams, v.tscore, {}, false, fmt)}</div>` : '';
  return `<div class="qz-board"><h1 class="qz-board-title">Leaderboard</h1><p class="muted">After question ${v.qi + 1} of ${v.total}</p>
    ${teams}<div class="qz-brows">${rows}</div>${mine}</div>`;
}
function countUp() {
  document.querySelectorAll('.qz-brow').forEach((r, i) => r.style.animationDelay = i * 60 + 'ms');
  const els = [...document.querySelectorAll('.sc[data-to]')];
  const t0 = performance.now() + 400, dur = 1100;
  const step = t => {
    const k = Math.min(1, Math.max(0, (t - t0) / dur)), e = 1 - Math.pow(1 - k, 3);
    els.forEach(el => { const a = +el.dataset.from, b = +el.dataset.to; el.textContent = fmt(Math.round(a + (b - a) * e)); });
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- final ----------
const MEDAL = ['🥇', '🥈', '🥉'];
function titleChip(b) {
  return b ? `<span class="qz-title-chip" style="--tc:${b.color}">${esc(b.title)}</span>` : '';
}
function winnerNames(v) {
  const r = v.result, ids = r.winners;
  return ids.map(id => r.standings.find(s => s.id === id)?.name || '?');
}
function finalHTML(v) {
  const r = v.result, st = r.standings, badges = v.badges || {};
  const myId = v.me?.id;
  const mine = st.find(s => s.id === myId);
  const names = winnerNames(v);
  const champScore = st[0] ? st[0].score : 0;
  const banner = r.teams ? (TeamsUI.champHTML(r, 'Quiz', `${fmt(r.teams[0].score)} points average`) || `<div class="qz-champ none"><h2>No winner this time</h2></div>`) : names.length
    ? `<div class="qz-champ"><div class="crown">👑</div>
        <small>${names.length > 1 ? 'Co-champions' : 'Quiz Champion'}</small>
        <h2>${names.map(esc).join(' <i>&</i> ')}</h2>
        <span>${fmt(champScore)} points${names.length > 1 ? ' each' : ''}</span></div>`
    : `<div class="qz-champ none"><h2>No winner this time</h2><span>Nobody scored any points</span></div>`;
  // Podium shows the first three rows; places come from the standings so ties share a place.
  const top = st.slice(0, 3);
  const podium = [top[1], top[0], top[2]].map((x, i) => {
    if (!x) return '<div class="qz-pod empty"></div>';
    const h = x.place === 1 ? 'p1' : x.place === 2 ? 'p2' : 'p3';
    return `<div class="qz-pod ${h}" style="--d:${[1.0, 1.6, 0.4][i]}s;--h:${hue(x.name)}">
      <div class="who"><i class="av">${esc(initials(x.name))}</i><b>${esc(x.name)}</b><span>${fmt(x.score)} pts</span></div>
      <div class="col"><span class="qz-medal">${MEDAL[x.place - 1] || ''}</span><span class="pl">${x.place}</span></div></div>`;
  }).join('');
  const awards = r.awards.length ? `<div class="qz-awards">${r.awards.map((a, i) => `<div class="qz-award" style="animation-delay:${2.4 + i * 0.2}s">
      <span class="ic">${a.icon}</span><small>${esc(a.title)}</small><b>${esc(a.name)}</b><em>${esc(a.detail)}</em></div>`).join('')}</div>` : '';
  let me = '';
  if (mine) {
    const b = badges[myId];
    const won = r.winners.includes(myId);
    me = `<div class="qz-mine big ${won ? 'won' : ''}">
      ${won ? `<div class="qz-youwon">🏆 You won${r.teams ? ' with your team' : r.winners.length > 1 ? ' (shared)' : ''}!</div>` : r.teams ? `Your team finished <b>${ord(mine.place)}</b> of ${r.teams.length}` : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${mine.correct}/${r.played} correct · ${fmt(mine.score)} pts${b ? ` · ${titleChip(b)}` : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}
      ${b && v.counted && b.nextTitle ? `<div class="muted small">${b.winsToNext} more win${b.winsToNext === 1 ? '' : 's'} to become ${esc(b.nextTitle)}</div>` : ''}
    </div>`;
  }
  const rows = st.map(x => `<tr class="${x.id === myId ? 'me' : ''} ${x.place === 1 && x.score > 0 ? 'win' : ''}">
      <td class="place">${x.place <= 3 && x.score > 0 ? MEDAL[x.place - 1] : x.place}</td>
      <td><b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td>
      <td>${x.correct}/${r.played}</td><td>🔥${x.best}</td><td class="mmr">${fmt(x.score)}</td></tr>`).join('');
  return `<div class="qz-final">
    <h1 class="qz-board-title">${esc(r.title)}</h1>
    <p class="muted">Final results${r.played < r.total ? ` · ended after ${r.played} of ${r.total} questions` : ''}</p>
    ${banner}
    ${r.teams ? TeamsUI.resultsHTML(r, myId, x => fmt(x) + ' avg') : `<div class="qz-podium">${podium}</div>`}
    ${awards}
    ${me}
    ${v.isHost ? '<p class="qz-err" id="finalProblem"></p>' : ''}
    <div class="glass qz-results"><h3>Rankings</h3><table class="qz-table"><thead><tr><th>#</th><th>Player</th><th>Correct</th><th>Best streak</th><th>Score</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="muted small">${v.counted ? 'Wins and podiums are saved to the Quiz Hall of Fame.' : 'Play with 2 or more players to count toward the Quiz Hall of Fame.'}
      <a href="/leaderboard#quiz" target="_blank">🏆 Quiz Hall of Fame</a></p></div>
  </div>`;
}

// "And the winner is…" announcement, shown to everyone when the quiz ends.
function announce(v) {
  const r = v.result, names = winnerNames(v);
  const myWin = v.me && r.winners.includes(v.me.id);
  const ov = document.createElement('div');
  ov.className = 'qz-announce';
  ov.innerHTML = `<div class="stage1"><small>${esc(r.title)}</small><h2>And the winner is<span class="dots"><i>.</i><i>.</i><i>.</i></span></h2></div>
    <div class="stage2">
      ${names.length ? `<div class="crown">👑</div>
        <small>${names.length > 1 ? "It's a tie! Co-champions" : 'Quiz Champion'}</small>
        <h1>${names.map(esc).join('<i> & </i>')}</h1>
        <span class="pts">${fmt(r.standings[0].score)} points</span>
        ${myWin ? '<div class="qz-youwon">🏆 That\'s you! Congratulations!</div>' : ''}`
      : `<h1>No winner</h1><span class="pts">Nobody scored this time</span>`}
      <button class="btn primary shine">See full rankings</button>
    </div>`;
  document.body.appendChild(ov);
  // drumroll
  for (let i = 0; i < 22; i++) tone(140 + (i % 2) * 20, 0.05, 'triangle', 0.05 + i * 0.004, i * 0.11);
  setTimeout(() => { ov.classList.add('go'); sfx.fanfare(); confetti(0); }, 2700);
  const close = () => { ov.classList.add('out'); setTimeout(() => ov.remove(), 500); };
  ov.querySelector('button').onclick = close;
  setTimeout(() => ov.isConnected && close(), 9500);
}

// ---------- effects ----------
function confetti(delay = 2.2) {
  const box = document.createElement('div'); box.className = 'qz-confetti';
  const colors = ['#e9b44c', '#ffe2a0', '#e0503d', '#4cc38a', '#5aa0ff', '#b57bff'];
  for (let i = 0; i < 120; i++) {
    const p = document.createElement('i');
    p.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${delay + Math.random() * 2.5}s;animation-duration:${2.8 + Math.random() * 2.5}s;--x:${(Math.random() - 0.5) * 200}px;--r:${Math.random() * 720}deg`;
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 10000);
}
function burst() {
  const box = document.createElement('div'); box.className = 'qz-burst';
  for (let i = 0; i < 28; i++) {
    const p = document.createElement('i'), a = (i / 28) * Math.PI * 2, d = 120 + Math.random() * 120;
    p.style.cssText = `--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;background:${['#e9b44c', '#4cc38a', '#ffe2a0'][i % 3]}`;
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 1200);
}

// ---------- timer loop ----------
let lastSec = -1;
function loop() {
  const t = document.querySelector('.qz-timer');
  if (t) {
    const start = +t.dataset.start, end = +t.dataset.deadline;
    const left = Math.max(0, end - now()), frac = left / (end - start || 1);
    const sec = Math.ceil(left / 1000);
    t.querySelector('b').textContent = sec;
    t.querySelector('.prog').style.strokeDashoffset = String(119.4 * (1 - frac));
    t.classList.toggle('low', sec <= 5);
    if (sec !== lastSec) { if (sec <= 5 && sec > 0 && lastSec !== -1) sfx.tick(); lastSec = sec; }
  } else lastSec = -1;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- host bar ----------
function renderHostbar(v) {
  const hb = $('hostbar');
  if (!v.isHost || v.phase === 'lobby') { hb.classList.add('hidden'); return; }
  hb.classList.remove('hidden');
  const last = v.qi >= v.total - 1;
  const main = {
    intro: ['Skip intro ▶', 'next'],
    question: ['Reveal answer now ▶', 'next'],
    reveal: [last ? '🏆 Final results' : 'Leaderboard ▶', 'next'],
    board: ['Next question ▶', 'next'],
    final: ['🔁 Play again', 'start'],
  }[v.phase];
  const key = v.phase + '|' + v.round + '|' + last + '|' + v.auto;
  if (hb.dataset.key === key) return;
  hb.dataset.key = key;
  hb.innerHTML = `<div class="qz-hb-inner">
    ${v.phase === 'final' ? '<button class="btn" data-hb="lobby">✏️ Edit quiz</button>' : '<button class="btn ghost" data-hb="end">End quiz</button>'}
    ${v.auto && (v.phase === 'reveal' || v.phase === 'board') ? '<span class="muted small">Auto-advancing…</span>' : ''}
    <button class="btn primary shine" data-hb="${main[1]}">${main[0]}<kbd>Space</kbd></button></div>`;
}
$('hostbar').onclick = e => {
  const b = e.target.closest('[data-hb]'); if (!b) return;
  const a = b.dataset.hb;
  if (a === 'next') socket.emit('quiz:next');
  else if (a === 'start') socket.emit('host:start');
  else if (a === 'lobby') socket.emit('quiz:lobby');
  else if (a === 'end' && confirm('End the quiz now and show final results?')) socket.emit('quiz:end');
};
document.addEventListener('keydown', e => {
  if (!S?.isHost || S.phase === 'lobby' || e.target.closest('input,textarea,select')) return;
  if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
    e.preventDefault();
    if (S.phase === 'final') return;
    socket.emit('quiz:next');
  }
});

// =====================================================================
// Host editor (lobby)
// =====================================================================
let Q = null;              // { title, auto, questions }
let sel = 0;
let editorMounted = false;
const imgData = {};        // image id -> data URL (for drafts/export)
const blankQ = () => ({ type: 'mc', text: '', image: null, blur: false, revealImage: null, revealText: '', options: ['', '', '', ''], correct: [], accept: [], time: 20, points: 1 });

function mountEditor(v) {
  if (!Q) {
    Q = { title: v.edit.title, auto: v.auto, questions: v.edit.questions.map(q => ({ ...blankQ(), ...q })) };
    if (!Q.questions.length) {
      let draft = null;
      try { draft = JSON.parse(localStorage[DRAFT_KEY] || 'null'); } catch {}
      if (draft && Array.isArray(draft.questions) && draft.questions.length) { loadQuizFile(draft, true); }
      else Q.questions.push(blankQ());
    }
  }
  editorMounted = true;
  $('stage').innerHTML = `<div class="qz-editor">
    <section class="qz-ed-main glass">
      <div class="qz-ed-top">
        <input id="qzTitleIn" class="qz-title-in" maxlength="60" value="${esc(Q.title)}" placeholder="Quiz title">
        <div class="qz-ed-tools">
          <button class="btn ghost small" id="importBtn" title="Load a quiz file">📂 Import</button>
          <button class="btn ghost small" id="exportBtn" title="Save this quiz to a file">💾 Export</button>
          <button class="btn ghost small" id="newQuizBtn">🗑 New</button>
        </div>
      </div>
      <div class="qz-ed-body">
        <ol class="qz-qlist" id="qlist"></ol>
        <div class="qz-form" id="qform"></div>
      </div>
    </section>
    <aside class="qz-ed-side glass">
      <h2>Players</h2>
      <p class="muted small">Send this link. Up to ${v.maxPlayers} players can join from their phones.</p>
      <div class="qz-invite"><input readonly value="${esc(inviteLink())}" id="inviteIn"><button class="btn" id="inviteCopy">Copy</button></div>
      <div class="qz-pcount"><b id="sideCount">0</b> / ${v.maxPlayers} joined</div>
      <div class="qz-chips" id="sidePlayers"></div>
      <div id="sideTeams"></div>
      <div id="botsBox"></div>
      <label class="qz-toggle"><input type="checkbox" id="autoIn" ${Q.auto ? 'checked' : ''}><span></span> Auto-advance after each question</label>
      <p class="qz-err" id="problem"></p>
      <button class="btn primary wide shine" id="startBtn">⚡ Start quiz</button>
    </aside>
  </div>`;
  $('qzTitleIn').oninput = e => { Q.title = e.target.value; scheduleSave(); };
  $('autoIn').onchange = e => { Q.auto = e.target.checked; scheduleSave(true); };
  $('inviteCopy').onclick = copyInvite;
  $('inviteIn').onclick = e => e.target.select();
  $('startBtn').onclick = () => { flushSave(); socket.emit('host:start'); };
  $('exportBtn').onclick = exportQuiz;
  $('importBtn').onclick = () => $('importPick').click();
  $('newQuizBtn').onclick = () => {
    if (!confirm('Start a new empty quiz? Export first if you want to keep this one.')) return;
    Q.questions = [blankQ()]; Q.title = 'Quiz Battle'; sel = 0; $('qzTitleIn').value = Q.title; renderList(); renderForm(); scheduleSave(true);
  };
  sel = Math.min(sel, Q.questions.length - 1);
  renderList(); renderForm();
  if (!v.edit.questions.length && Q.questions.some(q => q.text)) scheduleSave(true);
}
function updateLobbySide(v) {
  if (!editorMounted) return;
  $('sideCount').textContent = v.playerCount;
  $('sidePlayers').innerHTML = playerChips(v, true);
  const t = $('sideTeams'), k = JSON.stringify(v.teams);
  if (t.dataset.k !== k) { t.dataset.k = k; t.innerHTML = teamsLobbyHTML(v); TeamsUI.bind(t, sendTeam); }
  $('problem').textContent = pendingSave ? '' : (v.edit?.problem || (v.playerCount ? '' : 'Waiting for players to join…'));
  $('startBtn').disabled = !!(v.edit?.problem) && !pendingSave;
}

function qSummary(q) {
  return q.text || (q.image ? '(picture)' : 'Untitled question');
}
const TYPE_LABEL = { mc: 'Multiple choice', tf: 'True / False', type: 'Type answer' };
function renderList() {
  $('qlist').innerHTML = Q.questions.map((q, i) => `<li class="${i === sel ? 'on' : ''}" data-i="${i}">
      <span class="n">${i + 1}</span>
      ${q.image ? `<img src="${esc(imgSrc(q))}" alt="">` : `<span class="ty">${q.type === 'mc' ? 'ABCD' : q.type === 'tf' ? 'T/F' : 'Aa'}</span>`}
      <span class="tx">${esc(qSummary(q))}</span>
    </li>`).join('') + `<li class="add" id="addQ">＋ Add question</li>`;
  $('qlist').onclick = e => {
    if (e.target.closest('#addQ')) {
      if (Q.questions.length >= 50) return toast('50 questions max');
      const last = Q.questions[Q.questions.length - 1];
      Q.questions.push({ ...blankQ(), time: last ? last.time : 20 });
      sel = Q.questions.length - 1; renderList(); renderForm(); scheduleSave(); $('qText')?.focus();
      return;
    }
    const li = e.target.closest('li[data-i]');
    if (li) { sel = +li.dataset.i; renderList(); renderForm(); }
  };
}
function imgSrc(q, field = 'image') {
  const id = q[field];
  return imgData[id] || q[field + 'Url'] || `/quiz-img/${gameId}/${id}`;
}
function dropHTML(q, field) {
  const has = q[field];
  const label = field === 'image' ? '🖼 Add a picture' : '🖼 Add an answer picture';
  const sub = field === 'image' ? 'Click, drop a file, or paste (Ctrl+V)' : 'Shown only when the answer is revealed';
  return `<div class="qz-drop ${has ? 'has' : ''} ${field === 'revealImage' ? 'small-drop' : ''}" data-drop="${field}">
    ${has ? `<img src="${esc(imgSrc(q, field))}" alt=""><button class="btn small qz-rm" data-rm="${field}">✕ Remove</button>`
      : `<div><b>${label}</b><small>${sub}</small></div>`}</div>`;
}

function renderForm() {
  const q = Q.questions[sel];
  if (!q) { $('qform').innerHTML = ''; return; }
  let answers = '';
  if (q.type === 'mc') {
    answers = `<div class="qz-ed-opts">${[0, 1, 2, 3].map(i => `<div class="qz-ed-opt c${i} ${q.correct.includes(i) ? 'ok' : ''}">
        <span class="L">${LETTERS[i]}</span>
        <input data-opt="${i}" maxlength="90" placeholder="Answer ${i + 1}${i >= 2 ? ' (optional)' : ''}" value="${esc(q.options[i] || '')}">
        <button class="tick" data-tick="${i}" title="Mark as correct">✓</button></div>`).join('')}</div>
      <p class="muted small">Tap ✓ on the correct answer. You can tick more than one.</p>`;
  } else if (q.type === 'tf') {
    answers = `<div class="qz-ed-opts tf">${['True', 'False'].map((t, i) => `<button class="qz-ed-opt c${i} ${q.correct[0] === i ? 'ok' : ''}" data-tf="${i}"><span class="L">${i ? '✗' : '✓'}</span><b>${t}</b><span class="tick">✓</span></button>`).join('')}</div>
      <p class="muted small">Tap the correct one.</p>`;
  } else {
    answers = `<label>Accepted answers <input id="acceptIn" maxlength="300" placeholder="e.g. Manila, City of Manila" value="${esc((q.accept || []).join(', '))}"></label>
      <p class="muted small">Separate with commas. Capital letters, accents and punctuation are ignored.</p>`;
  }
  $('qform').innerHTML = `
    <div class="qz-ed-row">
      <div class="seg" id="typeSeg">${Object.entries(TYPE_LABEL).map(([k, l]) => `<button data-type="${k}" class="${q.type === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="qz-ed-acts">
        <button class="btn ghost small" data-move="-1" ${sel === 0 ? 'disabled' : ''} title="Move up">↑</button>
        <button class="btn ghost small" data-move="1" ${sel === Q.questions.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
        <button class="btn ghost small" id="dupQ" title="Duplicate">⧉</button>
        <button class="btn ghost small danger" id="delQ" title="Delete">🗑</button>
      </div>
    </div>
    <label>Question ${sel + 1}<textarea id="qText" maxlength="240" rows="2" placeholder="Type your question…">${esc(q.text)}</textarea></label>
    ${dropHTML(q, 'image')}
    ${q.image ? `<label class="qz-toggle qz-blur-opt"><input type="checkbox" id="blurIn" ${q.blur ? 'checked' : ''}><span></span> Blur this picture until the answer is revealed</label>` : ''}
    ${answers}
    <details class="qz-reveal-ed" ${q.revealImage || q.revealText ? 'open' : ''}>
      <summary>✨ Answer reveal <small>(optional): a picture or note shown with the answer</small></summary>
      ${dropHTML(q, 'revealImage')}
      <label>Answer note <input id="revealTextIn" maxlength="160" placeholder="e.g. Mount Everest is 8,849 m tall" value="${esc(q.revealText || '')}"></label>
    </details>
    <div class="qz-ed-row">
      <label>Time limit <select id="timeIn">${[5, 10, 15, 20, 30, 45, 60, 90, 120].map(t => `<option value="${t}" ${q.time === t ? 'selected' : ''}>${t} seconds</option>`).join('')}</select></label>
      <label>Points <select id="ptsIn"><option value="1" ${q.points === 1 ? 'selected' : ''}>Standard</option><option value="2" ${q.points === 2 ? 'selected' : ''}>Double ⚡</option><option value="0" ${q.points === 0 ? 'selected' : ''}>No points</option></select></label>
    </div>`;
  const f = $('qform');
  $('qText').oninput = e => { q.text = e.target.value; updateListItem(); scheduleSave(); };
  $('timeIn').onchange = e => { q.time = +e.target.value; scheduleSave(); };
  $('ptsIn').onchange = e => { q.points = +e.target.value; scheduleSave(); };
  f.querySelectorAll('[data-opt]').forEach(inp => inp.oninput = () => { q.options[+inp.dataset.opt] = inp.value; scheduleSave(); });
  f.querySelectorAll('[data-tick]').forEach(b => b.onclick = () => {
    const i = +b.dataset.tick;
    q.correct = q.correct.includes(i) ? q.correct.filter(c => c !== i) : [...q.correct, i].sort();
    b.parentElement.classList.toggle('ok', q.correct.includes(i)); scheduleSave();
  });
  f.querySelectorAll('[data-tf]').forEach(b => b.onclick = () => { q.correct = [+b.dataset.tf]; renderForm(); scheduleSave(); });
  if ($('acceptIn')) $('acceptIn').oninput = e => { q.accept = e.target.value.split(',').map(s => s.trim()).filter(Boolean).slice(0, 6); scheduleSave(); };
  $('typeSeg').onclick = e => {
    const b = e.target.closest('[data-type]'); if (!b || b.dataset.type === q.type) return;
    q.type = b.dataset.type;
    if (q.type === 'tf') q.correct = [q.correct[0] === 1 ? 1 : 0];
    if (q.type === 'mc') { q.options = (q.options && q.options.length === 4 && q.options.join('') !== 'TrueFalse') ? q.options : ['', '', '', '']; if (q.options[0] === 'True') q.options = ['', '', '', '']; q.correct = []; }
    renderList(); renderForm(); scheduleSave();
  };
  f.querySelectorAll('[data-move]').forEach(b => b.onclick = () => {
    const j = sel + +b.dataset.move; if (j < 0 || j >= Q.questions.length) return;
    [Q.questions[sel], Q.questions[j]] = [Q.questions[j], Q.questions[sel]]; sel = j; renderList(); renderForm(); scheduleSave();
  });
  $('dupQ').onclick = () => { Q.questions.splice(sel + 1, 0, JSON.parse(JSON.stringify(q))); sel++; renderList(); renderForm(); scheduleSave(); };
  $('delQ').onclick = () => {
    if ((q.text || q.image) && !confirm('Delete this question?')) return;
    Q.questions.splice(sel, 1); if (!Q.questions.length) Q.questions.push(blankQ());
    sel = Math.min(sel, Q.questions.length - 1); renderList(); renderForm(); scheduleSave();
  };
  f.querySelectorAll('[data-drop]').forEach(drop => {
    const field = drop.dataset.drop;
    drop.onclick = e => {
      if (e.target.closest('[data-rm]')) { q[field] = null; q[field + 'Url'] = null; if (field === 'image') q.blur = false; renderList(); renderForm(); scheduleSave(); return; }
      if (!q[field]) { pickField = field; $('filePick').click(); }
    };
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); const file = e.dataTransfer.files[0]; if (file) setPicture(file, field); };
  });
  if ($('blurIn')) $('blurIn').onchange = e => { q.blur = e.target.checked; scheduleSave(); };
  $('revealTextIn').oninput = e => { q.revealText = e.target.value; scheduleSave(); };
}
function updateListItem() {
  const li = document.querySelector(`#qlist li[data-i="${sel}"] .tx`);
  if (li) li.textContent = qSummary(Q.questions[sel]);
}
let pickField = 'image';
$('filePick').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) setPicture(f, pickField); };
document.addEventListener('paste', e => {
  if (!editorMounted) return;
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (!item) return;
  e.preventDefault();
  const q = Q.questions[sel];
  // Paste fills the question picture first, then the answer picture.
  setPicture(item.getAsFile(), q.image && !q.revealImage ? 'revealImage' : 'image');
});

// Shrink big photos before sending (max 1280px, JPEG). Small GIFs stay animated.
function readFile(file) { return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); }); }
async function shrink(file) {
  if (file.type === 'image/gif' && file.size < 1.8e6) return readFile(file);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}
function uploadData(dataUrl) {
  return new Promise(ok => socket.timeout(20000).emit('quiz:img', dataUrl, (err, res) => ok(err ? { error: 'Upload timed out' } : res)));
}
async function setPicture(file, field = 'image') {
  if (!file.type.startsWith('image/')) return toast('That is not a picture');
  const q = Q.questions[sel];
  const drop = document.querySelector(`[data-drop="${field}"]`); if (drop) drop.classList.add('busy');
  try {
    const data = await shrink(file);
    const res = await uploadData(data);
    if (res.error) return toast(res.error);
    imgData[res.id] = data;
    q[field] = res.id; q[field + 'Url'] = null;
    renderList(); renderForm(); scheduleSave(true);
  } catch { toast('Could not read that picture'); }
  finally { document.querySelector(`[data-drop="${field}"]`)?.classList.remove('busy'); }
}

// Save to the server (debounced) and keep a copy in this browser.
let pendingSave = null;
function scheduleSave(soon) {
  clearTimeout(pendingSave);
  pendingSave = setTimeout(flushSave, soon ? 50 : 500);
  $('problem') && ($('problem').textContent = '');
}
function flushSave() {
  clearTimeout(pendingSave); pendingSave = null;
  if (!Q) return;
  socket.emit('quiz:save', { title: Q.title, auto: Q.auto, questions: Q.questions.map(({ imageUrl, revealImageUrl, ...q }) => q) });
  saveDraft();
}
function quizFile(withImages) {
  return {
    hasteQuiz: 1, title: Q.title, auto: Q.auto,
    questions: Q.questions.map(({ imageUrl, revealImageUrl, image, revealImage, ...q }) => ({ ...q,
      ...(withImages && image && imgData[image] ? { imageData: imgData[image] } : {}),
      ...(withImages && revealImage && imgData[revealImage] ? { revealImageData: imgData[revealImage] } : {}) })),
  };
}
function saveDraft() {
  try { localStorage[DRAFT_KEY] = JSON.stringify(quizFile(true)); }
  catch { try { localStorage[DRAFT_KEY] = JSON.stringify(quizFile(false)); } catch {} }
}
async function exportQuiz() {
  // Make sure every picture is available as data before writing the file.
  for (const q of Q.questions) {
    for (const field of ['image', 'revealImage']) {
      if (q[field] && !imgData[q[field]]) {
        try { const b = await (await fetch(imgSrc(q, field))).blob(); imgData[q[field]] = await readFile(b); } catch {}
      }
    }
  }
  const blob = new Blob([JSON.stringify(quizFile(true))], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (Q.title || 'quiz').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Quiz saved to your downloads. Import it next time.');
}
$('importPick').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const data = JSON.parse(await f.text()); await loadQuizFile(data, false); }
  catch { toast('That file is not a Haste quiz'); }
};
async function loadQuizFile(data, fromDraft) {
  if (!data || !Array.isArray(data.questions)) throw new Error('bad');
  const qs = data.questions.slice(0, 50).map(q => ({ ...blankQ(), ...q, image: null, imageUrl: null, revealImage: null, revealImageUrl: null }));
  Q.title = String(data.title || 'Quiz Battle').slice(0, 60);
  if (typeof data.auto === 'boolean') Q.auto = data.auto;
  Q.questions = qs.length ? qs : [blankQ()];
  sel = 0;
  if (editorMounted) { $('qzTitleIn').value = Q.title; $('autoIn').checked = Q.auto; renderList(); renderForm(); }
  toast(fromDraft ? 'Loaded your last quiz' : `Loaded ${qs.length} questions`);
  // Upload pictures in the background, then save.
  const waitSocket = () => new Promise(ok => socket.connected ? ok() : socket.once('connect', ok));
  await waitSocket();
  for (let i = 0; i < data.questions.length && i < qs.length; i++) {
    for (const [field, key] of [['image', 'imageData'], ['revealImage', 'revealImageData']]) {
      const d = data.questions[i][key];
      if (typeof d !== 'string' || !d.startsWith('data:image/')) continue;
      const res = await uploadData(d);
      if (res.id) { imgData[res.id] = d; qs[i][field] = res.id; }
    }
  }
  if (editorMounted) { renderList(); renderForm(); }
  scheduleSave(true);
}

boot();
