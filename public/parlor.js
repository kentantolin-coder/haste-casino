// Talk-and-vote party games: Odd One Out, Draw & Pass, Fib Finder, Caption It, Hive Mind, Who Said That?
// The server runs the rules; this page draws whichever game the room is.
let S = null, stageKey = '', board = null, autoSent = false, mergeFrom = null, lastTick = -1;
const drawings = new Map(); // "chain:idx" -> ops

const INFO = {
  oddone: { emblem: '🕵️', name: 'Odd One Out', how: [
    'Everyone gets the same secret word, except one hidden player: the odd one out. They only see the category.',
    'Take turns giving a one-word clue. Prove you know the word without giving it away!',
    'Then everyone votes on who the odd one out is. Catch them for points; if they slip by, they score big.',
    'A caught odd one out can still steal points by guessing the secret word.'] },
  telephone: { emblem: '📞', name: 'Draw & Pass', how: [
    'Everyone writes a short phrase. It is passed to the next player, who draws it.',
    'The drawing is passed on and the next player guesses what it shows, then the next draws that guess…',
    'At the end, every chain is replayed so you can see how "a cat running for president" turned into something else.',
    'Tap 👍 on the entries you love. Every like is worth 100 points.'] },
  fib: { emblem: '🤥', name: 'Fib Finder', how: [
    'A strange-but-true fact appears with a word missing.',
    'Write a fake answer that sounds real. Your fib is mixed in with the true answer.',
    'Then pick the answer you think is true. Find the truth for 200 points.',
    'Earn 100 points for every player who falls for your fib.'] },
  caption: { emblem: '😂', name: 'Caption It', how: [
    'A picture appears. Everyone writes their funniest caption for it.',
    'Captions are shown without names and everyone votes for their favourite (not your own!).',
    '100 points for every vote, plus 100 for the top caption of the round.',
    'The host can add your group\'s own pictures in the lobby. Otherwise built-in scenes are used.'] },
  hive: { emblem: '🧠', name: 'Hive Mind', how: [
    'A prompt appears, like "Name a pizza topping". Write one answer.',
    'You don\'t want to be right, you want to match everyone else!',
    'The most common answer scores 300 points for everyone who wrote it. Any other shared answer scores 100.',
    'Spelling and plurals are forgiven, and the host can merge answers that mean the same thing.'] },
  whosaid: { emblem: '🎤', name: 'Who Said That?', how: [
    'Everyone answers a few personal questions in secret.',
    'Then the answers are shown one at a time and everyone guesses who wrote each one.',
    '100 points for a right guess. Fool people and you get 50 points for each one who guessed wrong.',
    'Best with friends who think they know each other!'] },
};
Object.assign(INFO, {
  cluelink: { emblem: '🔗', name: 'Clue Link', team: true, how: [
    'Play in teams. Each round, one player per team sees a secret word. Every team gets the same word.',
    'That player types one-word clues. Teammates type guesses until someone gets it.',
    'Faster and with fewer clues scores more, and the first team to get it earns a bonus.',
    'The clue-giver changes every round. Clues that are too close to the word are refused!'] },
  twinminds: { emblem: '👯', name: 'Twin Minds', team: true, how: [
    'Play in teams. A prompt appears, like "Something you buy at a sari-sari store".',
    'Everyone answers on their own. Don\'t look at your teammates!',
    'Your team scores 100 points for each player in its biggest matching answer, plus 150 if the whole team matches.',
    'How well does your barkada really know each other?'] },
  splitclues: { emblem: '🧩', name: 'Split Clues', team: true, how: [
    'Play in teams. Each team must crack a 4-digit vault code.',
    'Every teammate sees different clues. Nobody can solve it alone, so share your clues by talking or in the team chat.',
    'Any teammate can type the code. A wrong code locks your vault for 3 seconds and costs a few points.',
    'The faster your team opens its vault compared to the others, the more you score.'] },
  triviarace: { emblem: '🏁', name: 'Team Trivia Race', team: true, how: [
    'Play in teams. Every team has a car on the same track.',
    'A trivia question appears and everyone answers on their own phone.',
    'Your car moves forward by the share of your team that got it right, with a boost when everyone does.',
    'The first team across the finish line wins!'] },
});
const LABELS = {
  teamSize: 'Team size', teamPick: 'Teams', length: 'Track length',
  rounds: 'Rounds', laps: 'Clue laps', drawTime: 'Drawing time', steps: 'Passes per chain', perPlayer: 'Questions each', items: 'Answers to guess',
};
const optLabel = (k, v) => k === 'teamSize' ? { 2: 'Duos', 3: 'Trios', 4: 'Squads of 4' }[v] : k === 'teamPick' ? { shuffle: 'Shuffle', pick: 'Pick teams' }[v] : k === 'length' ? v[0].toUpperCase() + v.slice(1) : (v === 'auto' ? 'Auto' : v === 'all' ? (k === 'steps' ? 'Everyone' : 'All') : k === 'drawTime' ? v + 's' : String(v));

const sfx = {
  phase: () => { Party.tone(523, 0.1, 'triangle', 0.06); Party.tone(784, 0.14, 'triangle', 0.06, 0.08); },
  send: () => Party.tone(880, 0.07, 'sine', 0.05),
  reveal: () => [523, 659, 784, 1047].forEach((f, i) => Party.tone(f, 0.16, 'triangle', 0.07, i * 0.08)),
  tick: () => Party.tone(880, 0.04, 'square', 0.03),
  like: () => Party.tone(1175, 0.08, 'sine', 0.05),
};
const act = (a, v) => Party.emit('pl:act', { a, v });
const pName = id => { const p = S.players.find(x => x.id === id); return p ? p.name : '?'; };
const pOf = id => S.players.find(x => x.id === id) || { id, name: '?' };

// ---------- state ----------
function onState(v, prev) {
  S = v;
  $('plTitle').textContent = `${v.emblem} ${v.title}`;
  $('plRanks').href = '/leaderboard#' + v.type;
  document.title = `${v.title} · Haste Casino`;
  $('plRound').textContent = v.phase === 'lobby' ? 'Lobby' : v.phase === 'final' ? 'Results' : roundLabel(v);
  const key = keyOf(v);
  const typing = document.activeElement && document.activeElement.matches('.tm-name');
  if (key !== stageKey && !(typing && (v.phase === 'lobby' || v.phase === 'final') && prev && prev.phase === v.phase)) {
    stageKey = key;
    render();
    if (prev && prev.phase !== v.phase) (v.phase === 'reveal' || v.phase === 'replay') ? sfx.reveal() : v.phase !== 'final' && sfx.phase();
  } else update();
  if (prev && prev.phase !== 'final' && v.phase === 'final' && v.result) {
    const st = v.result.standings, w = st.filter(s => s.place === 1);
    const champTeam = v.result.teams && v.result.teams[0];
    if (champTeam) Party.announce({ small: `${v.title} champions`, name: v.result.winners.length ? champTeam.name : '', sub: v.result.winners.length ? w.map(s => s.name).join(', ') : '', mine: v.result.winners.includes(v.me.id) });
    else Party.announce({ small: `${v.title} champion`, name: v.result.winners.length ? w.map(s => s.name).join(' & ') : '', sub: v.result.winners.length ? `${st[0].score} points` : '', mine: v.result.winners.includes(v.me.id) });
  }
}
function roundLabel(v) {
  if (v.type === 'telephone') return v.phase === 'replay' ? `Chain ${v.rp.chain + 1}/${v.chainsN}` : `Pass ${v.step + 1}/${v.steps}`;
  if (v.type === 'whosaid') return v.phase === 'answer' ? 'Answering' : `Answer ${v.round}/${v.rounds}`;
  if (v.type === 'triviarace') return `Question ${v.round}`;
  return `Round ${v.round}/${v.rounds}`;
}
// The screen is rebuilt only when this changes; smaller changes (who is done, scores) update in place.
function keyOf(v) {
  const k = [v.phase, v.round];
  if (v.phase === 'lobby' || v.phase === 'final') return k.join('|') + '|' + JSON.stringify(v.settings) + '|' + JSON.stringify(v.teams || '') + (v.type === 'caption' ? '|' + (v.images || []).join(',') : '');
  if (v.type === 'oddone') k.push(v.turnNo, v.myVote, v.wordOptions ? 1 : 0);
  if (v.type === 'telephone') k.push(v.step, v.task && v.task.submitted, v.rp && `${v.rp.chain}.${v.rp.idx}`);
  if (['fib', 'caption'].includes(v.type)) k.push(v.myText != null, v.myPick);
  if (v.type === 'hive') k.push(v.myText != null, v.groups && v.groups.map(g => g.n).join(','));
  if (v.type === 'whosaid') k.push(!!v.mine, v.myGuess);
  if (v.type === 'cluelink') k.push(!!v.word, v.isGiver);
  if (v.type === 'twinminds') k.push(v.myText != null);
  if (v.type === 'splitclues') k.push(!!v.code);
  if (v.type === 'triviarace') k.push(v.myAnswer);
  return k.join('|');
}

// ---------- layout ----------
function render() {
  const st = $('stage');
  board = null; autoSent = false; mergeFrom = null;
  if (S.phase === 'lobby') { st.innerHTML = lobbyHTML(); bindLobby(); return; }
  if (S.phase === 'final') { st.innerHTML = finalHTML(); bindLobby(); paintDrawings(); return; }
  st.innerHTML = `<div class="pl-room">
    <section class="pl-main-col">
      <div class="pl-bar"><div class="sk-timer" id="plTimer"><b id="plSecs"></b></div><div class="pl-bar-txt" id="plBar"></div>
        ${S.isHost && (S.phase === 'reveal' || S.phase === 'replay') ? '<button class="btn" id="plNext">Next ➜</button>' : ''}</div>
      <div class="pl-card glass" id="plCard">${(VIEWS[S.type] || (() => ''))()}</div>
    </section>
    <aside class="pl-side glass"><h3>${S.teams ? 'Teams' : 'Players'}</h3><div id="plPlayers"></div></aside>
  </div>`;
  if ($('plNext')) $('plNext').onclick = () => act('next');
  bindCard();
  update();
}
function update() {
  if (S.phase === 'lobby') { const c = $('plChips'); if (c) c.innerHTML = chipsHTML(); const b = $('startBtn'); if (b) b.disabled = S.players.filter(p => p.connected).length < S.min; return; }
  if (S.phase === 'final') return;
  const done = new Set(doneList()), wait = waiting();
  if (S.teams) {
    $('plPlayers').innerHTML = Party.teamBoardHTML(S.teams, S.tscore, S.tgains, ['reveal', 'show'].includes(S.phase));
    const bar = $('plBar'); if (bar) bar.innerHTML = barText(wait);
    (LIVE[S.type] || (() => {}))();
    return;
  }
  $('plPlayers').innerHTML = [...S.players].filter(p => p.playing || p.score).sort((a, b) => b.score - a.score).map((p, i) => `<div class="sk-p ${p.id === S.me.id ? 'me' : ''} ${done.has(p.id) ? 'got' : ''} ${p.connected ? '' : 'off'}">
      <span class="rk">#${i + 1}</span>${avatar(p)}<b>${esc(p.name)}</b>${S.gains[p.id] && showGains() ? `<i class="pl-gain">+${S.gains[p.id]}</i>` : ''}<span class="sc">${p.score}</span>${done.has(p.id) ? '<i class="sk-tag">✓</i>' : ''}
      ${S.isHost && p.id !== S.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</div>`).join('')
    + (S.players.some(p => !p.playing && p.connected) ? `<p class="muted small">Watching: ${S.players.filter(p => !p.playing && p.connected).map(p => esc(p.name)).join(', ')}</p>` : '');
  const bar = $('plBar');
  if (bar) bar.innerHTML = barText(wait);
  // likes change in place, so the replay does not flash on every 👍
  if (S.type === 'telephone' && S.chain) for (const e of S.chain.entries) {
    const el = document.querySelector(`[data-entry="${S.chain.chain}:${e.idx}"] .pl-entry-by`);
    if (!el) continue;
    const b = el.querySelector('.pl-like'), m = el.querySelector('.pl-likes');
    if (b) { b.textContent = `👍 ${e.likes || ''}`; if (e.liked) { b.classList.add('on'); b.disabled = true; } }
    if (m) m.textContent = `👍 ${e.likes}`;
    else if (e.mine && e.likes) el.insertAdjacentHTML('beforeend', `<span class="pl-likes">👍 ${e.likes}</span>`);
  }
}
const showGains = () => ['reveal', 'replay'].includes(S.phase);
function doneList() {
  const t = S.type, ph = S.phase;
  if (t === 'oddone') return [];
  if (t === 'telephone') return ['write', 'draw', 'guess'].includes(ph) ? S.done : [];
  if (t === 'whosaid') return ph === 'answer' ? S.answered : [];
  if (t === 'triviarace') return ph === 'ask' ? S.answered || [] : [];
  if (ph === 'write') return S.written || [];
  return [];
}
function waiting() {
  const done = new Set(doneList());
  return S.players.filter(p => p.playing && p.connected && !done.has(p.id));
}
function barText(wait) {
  const ph = S.phase;
  if (S.type === 'oddone' && ph === 'clue') return `<b>${S.turn === S.me.id ? 'Your turn: give a clue!' : `${esc(pName(S.turn))} is thinking of a clue…`}</b><small>Clue ${S.turnNo} of ${S.turnsTotal}</small>`;
  if (S.type === 'oddone' && ph === 'guess') return '<b>The odd one out is guessing the word…</b>';
  if (ph === 'reveal' || ph === 'replay') return `<b>${ph === 'replay' ? 'The big reveal' : 'Results'}</b><small>${S.isHost ? 'Tap Next when everyone is ready' : 'Next one coming up…'}</small>`;
  // while guessing or voting, only show how many are done, never who
  if (ph === 'vote' || (S.type === 'whosaid' && ph === 'guess')) {
    const n = ph === 'vote' ? (S.type === 'oddone' ? S.votedN : S.pickedN) : S.guessedN;
    const total = S.players.filter(p => p.playing && p.connected).length - (S.type === 'whosaid' ? 1 : 0);
    const got = Math.min(n || 0, total);
    return `<b>${got} of ${total} ${ph === 'vote' ? 'votes' : 'guesses'} in</b><small>${got >= total ? 'Everyone is done!' : 'Waiting for the rest…'}</small>`;
  }
  if (S.type === 'cluelink' || S.type === 'splitclues') {
    if (ph === 'reveal') return `<b>Round results</b><small>${S.isHost ? 'Tap Next when everyone is ready' : 'Next round coming up…'}</small>`;
    const solved = Object.keys(S.solved || {}).length, total = S.teams.list.length;
    return `<b>${solved} of ${total} teams ${S.type === 'cluelink' ? 'got the word' : 'opened their vault'}</b><small>${S.type === 'cluelink' ? (S.isGiver ? 'You are giving the clues' : 'Guess the word your teammate is hinting at') : 'Share your clues with your team!'}</small>`;
  }
  if (S.type === 'triviarace' && ph === 'show') return `<b>The cars move!</b><small>First to ${S.goal} wins</small>`;
  const n = wait.length;
  const what = { write: 'writing', draw: 'drawing', guess: 'guessing', vote: 'voting', answer: 'answering' }[ph] || 'playing';
  return `<b>${n ? `Waiting for ${n} player${n === 1 ? '' : 's'}` : 'Everyone is done!'}</b><small>${n && n <= 4 ? wait.map(p => esc(p.name)).join(', ') + ' still ' + what : ''}</small>`;
}

// ---------- shared pieces ----------
const inputHTML = (ph, max, btn = 'Send') => `<form class="pl-form" id="plForm" autocomplete="off"><input id="plInput" maxlength="${max}" placeholder="${esc(ph)}" enterkeyhint="send"><button class="btn primary">${btn}</button></form>`;
const sentHTML = (label, text) => `<div class="pl-sent"><small>${label}</small><b>${esc(text)}</b><span class="muted">Waiting for the others…</span></div>`;
const watchHTML = () => (S.me.playing ? '' : '<p class="pl-watch">👀 You joined during a game. You are watching this one and will play in the next.</p>');
const playerPicker = (exclude, mine, attr) => `<div class="pl-pick">${S.players.filter(p => p.playing && !exclude.includes(p.id)).map(p => `<button class="pl-pp ${mine === p.id ? 'on' : ''}" ${attr}="${esc(p.id)}">${avatar(p, 'big')}<b>${esc(p.name)}</b></button>`).join('')}</div>`;
const gainsLine = () => {
  const g = S.gains[S.me.id];
  return g ? `<div class="pl-you-got">+${g} points for you!</div>` : '';
};
function bindForm(fn) {
  const f = $('plForm');
  if (!f) return;
  const inp = $('plInput');
  setTimeout(() => inp && matchMedia('(pointer:fine)').matches && inp.focus(), 50);
  f.onsubmit = e => { e.preventDefault(); const t = inp.value.trim(); if (!t) return; fn(t); sfx.send(); };
}
function bindCard() {
  const c = $('plCard');
  if (!c) return;
  c.querySelectorAll('[data-vote]').forEach(b => b.onclick = () => act('vote', b.dataset.vote));
  c.querySelectorAll('[data-guessp]').forEach(b => b.onclick = () => act('guess', b.dataset.guessp));
  c.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => act('pick', +b.dataset.pick));
  c.querySelectorAll('[data-guessw]').forEach(b => b.onclick = () => act('guess', +b.dataset.guessw));
  c.querySelectorAll('[data-like]').forEach(b => b.onclick = () => { const [chain, idx] = b.dataset.like.split(':').map(Number); act('like', { chain, idx }); sfx.like(); });
  c.querySelectorAll('[data-group]').forEach(b => b.onclick = () => {
    if (!S.isHost) return;
    const i = +b.dataset.group;
    if (mergeFrom == null) { mergeFrom = i; b.classList.add('sel'); Party.toast('Now tap the answer to merge it with'); }
    else if (mergeFrom === i) { mergeFrom = null; b.classList.remove('sel'); }
    else { act('merge', { a: mergeFrom, b: i }); mergeFrom = null; }
  });
  (BINDS[S.type] || (() => {}))();
  paintDrawings();
}
// Drawings arrive separately (they are too big to send with every update).
function paintDrawings() {
  document.querySelectorAll('canvas[data-draw]').forEach(cv => {
    const key = cv.dataset.draw, [chain, idx] = key.split(':').map(Number);
    if (drawings.has(key)) return dbPaint(cv, drawings.get(key));
    dbPaint(cv, []);
    Party.socket.emit('pl:drawing', { chain, idx }, r => {
      if (r && r.ops) { drawings.set(key, r.ops); document.querySelectorAll(`canvas[data-draw="${key}"]`).forEach(c => dbPaint(c, r.ops)); }
    });
  });
}
const sceneHTML = pic => !pic ? '' : pic.img ? `<div class="pl-pic"><img src="/parlor-img/${encodeURIComponent(Party.gameId)}/${encodeURIComponent(pic.img)}" alt=""></div>`
  : `<div class="pl-pic pl-scene" style="--bg:${pic.scene.bg}">${pic.scene.e.map((e, i) => `<span style="--i:${i}">${e}</span>`).join('')}</div>`;

// ---------- per game ----------
const VIEWS = {
  oddone() {
    const role = S.role === 'odd' ? `<div class="pl-role odd"><small>🕵️ You are the odd one out!</small><b>Category: ${esc(S.cat)}</b><span>You don't know the word. Listen to the clues and blend in.</span></div>`
      : `<div class="pl-role"><small>${S.role === 'watch' ? 'The secret word' : 'Your secret word'}</small><b>${esc(S.word || '')}</b><span>Category: ${esc(S.cat)}${S.role === 'watch' ? ' · you are watching' : ''}</span></div>`;
    const clues = `<div class="pl-clues">${S.clues.length ? S.clues.map(c => `<div class="pl-clue ${c.id === S.me.id ? 'me' : ''}">${avatar(pOf(c.id))}<b>${esc(pName(c.id))}</b><span>${esc(c.text)}</span>${c.lap > 1 ? '<i>2nd</i>' : ''}</div>`).join('') : '<p class="muted">No clues yet.</p>'}</div>`;
    if (S.phase === 'clue') return `${role}${clues}${S.turn === S.me.id ? inputHTML(S.role === 'odd' ? 'A clue that fits the category…' : 'One-word clue (not the word itself!)', 24, 'Give clue') : ''}`;
    if (S.phase === 'vote') return `${role}${clues}<h3 class="pl-h">Who is the odd one out?</h3>${S.me.playing ? playerPicker([S.me.id], S.myVote, 'data-vote') + '<p class="muted small">You can change your vote until everyone has voted.</p>' : ''}`;
    if (S.phase === 'guess') return S.wordOptions ? (S.role === 'odd' ? `<div class="pl-role odd"><small>You were caught!</small><b>Guess the secret word</b><span>Get it right and you steal 250 points.</span></div><div class="pl-opts">${S.wordOptions.map((w, i) => `<button class="btn pl-opt" data-guessw="${i}">${esc(w)}</button>`).join('')}</div>`
      : `${role}<div class="pl-big">🎯 Caught! Now they get one guess at the word…</div>`) : '';
    if (S.phase === 'reveal') {
      const votes = {}; for (const [a, b] of S.votes || []) (votes[b] ||= []).push(a);
      return `<div class="pl-reveal ${S.caught ? 'good' : 'bad'}">${avatar(pOf(S.odd), 'big')}<small>The odd one out was</small><h2>${esc(pName(S.odd))}</h2>
        <p>${S.oddLeft ? 'They left the game!' : S.caught ? (S.guess === S.word ? `Caught… but they guessed the word <b>${esc(S.word)}</b> and stole 250 points!` : `Caught! They guessed "${esc(S.guess || 'nothing')}". The word was <b>${esc(S.word)}</b>.`) : `${S.out ? `You voted out ${esc(pName(S.out))}. Wrong person!` : 'The vote was a tie.'} They got away! The word was <b>${esc(S.word)}</b>.`}</p></div>
        ${gainsLine()}
        <div class="pl-votes">${Object.entries(votes).sort((a, b) => b[1].length - a[1].length).map(([t, vs]) => `<div class="pl-vrow ${t === S.odd ? 'hit' : ''}"><b>${esc(pName(t))}</b><span>${vs.map(x => esc(pName(x))).join(', ')}</span><i>${vs.length}</i></div>`).join('')}</div>`;
    }
    return '';
  },

  telephone() {
    const t = S.task;
    if (['write', 'draw', 'guess'].includes(S.phase)) {
      if (!t) return watchHTML() + '<div class="pl-big">✏️ Everyone is busy…</div>';
      if (t.submitted) return sentHTML('Handed in', S.phase === 'draw' ? 'Your drawing' : 'Your answer');
      if (S.phase === 'write') return `<h3 class="pl-h">Write something for the next player to draw</h3>${inputHTML('e.g. ' + (t.idea || 'a dog on a skateboard'), 80, 'Pass it on')}
        <button class="btn ghost pl-idea" id="plIdea" type="button">🎲 Give me an idea</button>`;
      if (S.phase === 'draw') return `<div class="pl-role"><small>Draw this (from ${esc(t.from)})</small><b>${esc(t.text)}</b><span>No letters or numbers! Your drawing is handed in when time runs out.</span></div>
        <div class="db-wrap" id="plBoard"></div><button class="btn primary wide" id="plDone">✔ Done drawing</button>`;
      return `<h3 class="pl-h">What is this? (drawn by ${esc(t.from)})</h3><canvas class="pl-drawing" data-draw="${t.chain}:${t.promptIdx}"></canvas>${inputHTML('Your guess…', 80, 'Pass it on')}`;
    }
    if (S.phase === 'replay') {
      const ch = S.chain;
      return `<h3 class="pl-h">${esc(ch.owner)}'s chain</h3><div class="pl-chain">${ch.entries.map((e, i) => entryHTML(ch.chain, e, i === ch.entries.length - 1)).join('')}</div>`;
    }
    return '';
  },

  fib() {
    const q = `<div class="pl-q">${esc(S.question || '').replace('____', `<span class="blank">${S.answer ? esc(S.answer) : '_____'}</span>`)}</div>`;
    if (S.phase === 'write') return `${watchHTML()}${q}${!S.me.playing ? '' : S.myText != null ? sentHTML('Your fib', S.myText) : `${inputHTML('Write a fib that sounds true…', 40, 'Submit fib')}<p class="muted small">Don't know the real answer? Perfect, make one up!</p>`}`;
    if (S.phase === 'vote') return `${q}<h3 class="pl-h">Which one is the truth?</h3><div class="pl-opts col">${S.choices.map(c => `<button class="btn pl-opt ${S.myPick === c.i ? 'on' : ''}" ${c.mine ? 'disabled' : `data-pick="${c.i}"`}>${esc(c.text)}${c.mine ? ' <small>(yours)</small>' : ''}</button>`).join('')}</div>`;
    if (S.phase === 'reveal') return `${q}${gainsLine()}<div class="pl-results">${(S.choices || []).sort((a, b) => b.truth - a.truth).map(c => `<div class="pl-res ${c.truth ? 'truth' : ''}">
        <div><b>${esc(c.text)}</b><small>${c.truth ? '✅ The truth' : c.house ? '🏠 House fib' : `🤥 Fib by ${esc(c.name)}`}</small></div>
        <span>${c.pickers.length ? `${c.truth ? 'Found by' : 'Fooled'}: ${c.pickers.map(x => esc(pName(x))).join(', ')}` : '<i class="muted">nobody</i>'}</span></div>`).join('')}</div>`;
    return '';
  },

  caption() {
    const pic = sceneHTML(S.pic);
    if (S.phase === 'write') return `${watchHTML()}${pic}${!S.me.playing ? '' : S.myText != null ? sentHTML('Your caption', S.myText) : inputHTML('Write a funny caption…', 100, 'Submit')}`;
    if (S.phase === 'vote') return `${pic}<h3 class="pl-h">Vote for the funniest</h3><div class="pl-opts col">${S.choices.map(c => `<button class="btn pl-opt ${S.myPick === c.i ? 'on' : ''}" ${c.mine ? 'disabled' : `data-pick="${c.i}"`}>${esc(c.text)}${c.mine ? ' <small>(yours)</small>' : ''}</button>`).join('')}</div>`;
    if (S.phase === 'reveal') return `${pic}${gainsLine()}<div class="pl-results">${(S.choices || []).map(c => c).sort((a, b) => b.pickers.length - a.pickers.length).map(c => `<div class="pl-res ${(S.best || []).includes(c.i) ? 'truth' : ''}">
        <div><b>${(S.best || []).includes(c.i) ? '👑 ' : ''}${esc(c.text)}</b><small>by ${esc(c.name)}</small></div><span>${c.pickers.length} vote${c.pickers.length === 1 ? '' : 's'}</span></div>`).join('') || '<p class="muted">Not enough captions this round.</p>'}</div>`;
    return '';
  },

  hive() {
    const pr = `<div class="pl-q big">${esc(S.prompt || '')}</div>`;
    if (S.phase === 'write') return `${watchHTML()}${pr}${!S.me.playing ? '' : S.myText != null ? sentHTML('Your answer', S.myText) : `${inputHTML('Think like the crowd…', 30, 'Lock in')}<p class="muted small">Write what you think most people will write.</p>`}`;
    if (S.phase === 'reveal') {
      const max = Math.max(1, ...S.groups.map(g => g.n));
      return `${pr}${gainsLine()}${S.isHost ? '<p class="muted small">Host: tap two answers that mean the same thing to merge them.</p>' : ''}<div class="pl-groups">${S.groups.map(g => `<button class="pl-group ${g.top ? 'top' : ''} ${g.n < 2 ? 'solo' : ''}" data-group="${g.i}" style="--w:${(g.n / max * 100).toFixed(0)}%">
        <span class="fill"></span><b>${g.top ? '👑 ' : ''}${esc(g.label)}</b><small>${g.names.map(esc).join(', ')}</small><i>${g.n}</i></button>`).join('') || '<p class="muted">Nobody answered!</p>'}</div>`;
    }
    return '';
  },

  whosaid() {
    if (S.phase === 'answer') {
      if (!S.asks) return watchHTML() + '<div class="pl-big">✍️ Everyone is writing their answers…</div>';
      if (S.mine) return sentHTML('Answers saved', `${S.mine.filter(Boolean).length} answer${S.mine.filter(Boolean).length === 1 ? '' : 's'}`);
      return `<h3 class="pl-h">Answer in secret. Others will guess it was you!</h3><form id="plAnswers" class="pl-answers" autocomplete="off">${S.asks.map((q, i) => `<label>${esc(q)}<input maxlength="80" data-i="${i}" placeholder="Your answer…"></label>`).join('')}
        <button class="btn primary wide">Save my answers</button></form>`;
    }
    const it = S.item;
    if (!it) return '';
    const card = `<div class="pl-quote"><small>${esc(it.q)}</small><b>"${esc(it.text)}"</b></div>`;
    if (S.phase === 'guess') return `${card}${it.mine ? '<div class="pl-big">😐 This one is yours! Keep a straight face.</div>' : S.me.playing ? `<h3 class="pl-h">Who wrote this?</h3>${playerPicker([S.me.id], S.myGuess, 'data-guessp')}` : ''}`;
    const right = (S.guesses || []).filter(([, b]) => b === it.by).map(([a]) => pName(a));
    return `${card}<div class="pl-reveal good">${avatar(pOf(it.by), 'big')}<small>It was</small><h2>${esc(it.name)}</h2><p>${right.length ? `Guessed by ${right.map(esc).join(', ')}` : 'Nobody guessed it!'}</p></div>${gainsLine()}`;
  },
  cluelink() {
    const T = S.teams, mine = T && T.mine, solved = S.solved || {};
    if (S.phase === 'play') {
      if (mine == null) return watchHTML() + '<div class="pl-big">🔗 Teams are linking up…</div>';
      const top = S.isGiver
        ? `<div class="pl-role"><small>You give the clues. Your word is</small><b>${esc(S.word)}</b><span>One word per clue. Don't say the word or part of it!</span></div>`
        : solved[mine] ? `<div class="pl-role good"><small>Your team got it!</small><b>${esc(S.word)}</b><span>Waiting for the other teams…</span></div>`
        : `<div class="pl-role"><small>${esc(pName(S.giver))} is giving the clues</small><b>❓ ❓ ❓</b><span>Type your guesses. Any teammate can get it.</span></div>`;
      const box = solved[mine] ? '' : S.isGiver ? inputHTML('One-word clue…', 30, 'Give clue') : inputHTML('Your guess…', 30, 'Guess');
      return `${top}<div class="tm-feed" id="tmFeed">${feedHTML()}</div>${box}`;
    }
    if (S.phase === 'reveal') return `<div class="pl-role"><small>The word was</small><b>${esc(S.word)}</b></div>${teamGainsLine()}
      <div class="pl-results">${(S.feeds || []).map(f => { const t = teamOf(f.i), sv = solved[f.i]; return `<div class="pl-res ${sv ? 'truth' : ''}" style="--tc:${t.color}">
        <div><b>${t.emoji} ${esc(t.name)}</b><small>${esc(f.giver)}'s clues: ${f.clues.length ? f.clues.map(esc).join(', ') : 'none'}</small></div>
        <span>${sv ? `✅ ${(sv.at / 1000).toFixed(0)}s · +${sv.pts}` : '❌'}</span></div>`; }).join('')}</div>`;
    return '';
  },

  twinminds() {
    const pr = `<div class="pl-q big">${esc(S.prompt || '')}</div>`;
    if (S.phase === 'write') return `${watchHTML()}${pr}${S.teams.mine == null ? '' : S.myText != null ? sentHTML('Your answer', S.myText) : `${inputHTML('What will your teammates write?', 30, 'Lock in')}<p class="muted small">Don't peek at your teammates! Match them without talking.</p>`}`;
    if (S.phase === 'reveal') return `${pr}${teamGainsLine()}<div class="pl-results">${(S.answers || []).map(a => { const t = teamOf(a.i); return `<div class="pl-res ${a.best >= 2 ? 'truth' : ''}" style="--tc:${t.color}">
        <div><b>${t.emoji} ${esc(t.name)}${a.all ? ' · 🎯 All matched!' : ''}</b><small>${a.list.map(x => `${esc(x.name)}: <i>${esc(x.text || '—')}</i>`).join(' · ')}</small></div>
        <span>${a.best >= 2 ? `${a.best} matched` : 'No match'}</span></div>`; }).join('')}</div>`;
    return '';
  },

  splitclues() {
    const T = S.teams, mine = T && T.mine, solved = S.solved || {};
    if (S.phase === 'play') {
      if (mine == null) return watchHTML() + '<div class="pl-big">🧩 Teams are cracking their vaults…</div>';
      const hand = `<div class="tm-hand"><h4>🔎 Your clues <small>(only you can see these)</small></h4><ol>${S.hand.map(c => `<li>${esc(c)}</li>`).join('')}</ol>
        ${S.mates.length ? `<p class="muted small">${S.mates.map(m => `${esc(m.name)} has ${m.n} clue${m.n === 1 ? '' : 's'}`).join(' · ')}</p>` : ''}</div>`;
      const vault = solved[mine] ? `<div class="pl-role good"><small>Vault open!</small><b>🔓 ${esc(S.code || '')}</b><span>Waiting for the other teams…</span></div>`
        : `<form class="tm-vault" id="tmVault" autocomplete="off"><label>🔐 Vault code</label><input id="tmCode" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="0000"><button class="btn primary" id="tmOpen">Open</button></form><p class="muted small" id="tmLock"></p>`;
      return `${hand}${vault}<h4 class="pl-h">💬 Team chat</h4><div class="tm-feed" id="tmFeed">${feedHTML()}</div>${solved[mine] ? '' : inputHTML('Share a clue with your team…', 120, 'Send')}`;
    }
    if (S.phase === 'reveal') return `${teamGainsLine()}<div class="pl-results">${(S.codes || []).map(c => { const t = teamOf(c.i), sv = solved[c.i]; return `<div class="pl-res ${sv ? 'truth' : ''}" style="--tc:${t.color}">
        <div><b>${t.emoji} ${esc(t.name)}</b><small>Code: ${esc(c.code.join ? c.code.join('') : String(c.code))}</small></div>
        <span>${sv ? `🔓 ${ord(sv.order + 1)} · ${(sv.at / 1000).toFixed(0)}s · +${sv.pts}` : '🔒'}</span></div>`; }).join('')}</div>`;
    return '';
  },

  triviarace() {
    const q = S.q, show = S.phase === 'show';
    const track = `<div class="tm-track">${S.teams.list.map(t => { const pos = S.pos[t.i] || 0, mv = S.moved[t.i] || 0; return `<div class="tm-lane ${S.teams.mine === t.i ? 'mine' : ''}" style="--tc:${t.color};--p:${Math.min(1, pos / S.goal).toFixed(3)}">
      <span class="tm-lane-name">${t.emoji} ${esc(t.name)}</span><span class="tm-car">🏎️</span>${show && mv ? `<span class="tm-mv">+${mv}</span>` : ''}<span class="tm-flag">🏁</span></div>`; }).join('')}</div>`;
    if (!q) return track;
    const opts = `<div class="pl-opts col">${q.options.map((o, i) => `<button class="btn pl-opt ${S.myAnswer === i ? 'on' : ''} ${show && i === q.answer ? 'right' : ''} ${show && S.myAnswer === i && i !== q.answer ? 'wrong' : ''}" ${show || S.myAnswer != null || S.teams.mine == null ? 'disabled' : `data-ans="${i}"`}>${'ABCD'[i]}. ${esc(o)}</button>`).join('')}</div>`;
    return `${watchHTML()}${track}<div class="pl-q">${esc(q.text)}</div>${opts}${show ? `<p class="muted small center">${(S.right || []).includes(S.me.id) ? '✅ You got it!' : S.myAnswer == null ? 'You didn\'t answer.' : '❌ Not this time.'}</p>` : ''}`;
  },
};
const teamOf = i => (S.teams && S.teams.list.find(t => t.i === i)) || { name: 'Team', emoji: '', color: '#888' };
const teamGainsLine = () => { const g = S.teams && S.tgains && S.tgains[S.teams.mine]; return g ? `<div class="pl-you-got">+${g} points for your team!</div>` : ''; };
function feedHTML() {
  const f = S.feed || [];
  if (!f.length) return `<p class="muted small">${S.type === 'cluelink' ? (S.isGiver ? 'Give your first clue!' : 'Waiting for the first clue…') : 'Say what your clues are. Talk or type here.'}</p>`;
  return f.map(x => {
    const who = esc(pName(x.by)), me = x.by === S.me.id ? 'me' : '';
    if (x.kind === 'clue') return `<div class="tm-msg clue ${me}"><b>💡 ${who}</b><span>${esc(x.text)}</span></div>`;
    if (x.kind === 'guess') return `<div class="tm-msg guess ${me} ${x.ok ? 'ok' : ''}"><b>${who}</b><span>${x.ok ? '✅ ' : ''}${esc(x.text)}</span></div>`;
    if (x.kind === 'open') return `<div class="tm-msg guess ok"><b>${who}</b><span>🔓 ${esc(x.text)} opened the vault!</span></div>`;
    if (x.kind === 'wrong') return `<div class="tm-msg guess"><b>${who}</b><span>🔒 ${esc(x.text)} is wrong</span></div>`;
    return `<div class="tm-msg ${me}"><b>${who}</b><span>${esc(x.text)}</span></div>`;
  }).join('');
}
// Parts that change without redrawing the card (so a half-typed message is kept).
let feedSeen = '';
const LIVE = {
  cluelink: liveFeed,
  splitclues() {
    liveFeed();
    const l = $('tmLock'), b = $('tmOpen');
    const tries = S.wrong ? `${S.wrong} wrong tr${S.wrong === 1 ? 'y' : 'ies'} so far (−20 points each)` : '';
    if (l) l.textContent = S.locked > 0 ? '🔒 Wrong code! Try again in a moment…' : tries;
    if (b && S.locked > 0) { b.disabled = true; clearTimeout(LIVE.t); LIVE.t = setTimeout(() => { b.disabled = false; if (l) l.textContent = tries; }, S.locked); }
  },
};
function liveFeed() {
  const el = $('tmFeed'); if (!el) return;
  const k = JSON.stringify(S.feed);
  if (k === feedSeen && el.childElementCount) return;
  const fresh = S.feed && feedSeen && S.feed.length > JSON.parse(feedSeen || '[]').length;
  feedSeen = k;
  el.innerHTML = feedHTML();
  el.scrollTop = el.scrollHeight;
  if (fresh) { const last = S.feed[S.feed.length - 1]; if (last.by !== S.me.id) (last.ok || last.kind === 'open' ? sfx.send : sfx.tick)(); }
}
function entryHTML(chain, e, fresh, still) {
  const like = still ? (e.likes ? `<span class="pl-likes">👍 ${e.likes}</span>` : '') : e.mine ? '' : `<button class="pl-like ${e.liked ? 'on' : ''}" ${e.liked ? 'disabled' : `data-like="${chain}:${e.idx}"`}>👍 ${e.likes || ''}</button>`;
  return `<div class="pl-entry ${fresh ? 'fresh' : ''}" data-entry="${chain}:${e.idx}"><div class="pl-entry-by">${avatar(pOf(e.by))}<b>${esc(e.name)}</b><small>${e.idx === 0 ? 'wrote' : e.kind === 'draw' ? 'drew' : 'guessed'}</small>${like}${!still && e.mine && e.likes ? `<span class="pl-likes">👍 ${e.likes}</span>` : ''}</div>
    ${e.kind === 'draw' ? `<canvas class="pl-drawing" data-draw="${chain}:${e.idx}"></canvas>` : `<div class="pl-entry-text">${esc(e.text)}</div>`}</div>`;
}
const BINDS = {
  oddone() { bindForm(t => act('clue', t)); },
  telephone() {
    bindForm(t => act('submit', t));
    if ($('plIdea')) $('plIdea').onclick = () => { $('plInput').value = S.task.idea || ''; $('plInput').focus(); };
    if ($('plBoard')) {
      board = new DrawBoard($('plBoard'));
      $('plDone').onclick = () => { if (!board.result().length && !confirm('Hand in an empty drawing?')) return; act('submit', board.result()); sfx.send(); };
    }
    const ch = $('plCard').querySelector('.pl-chain');
    if (ch) { const f = ch.querySelector('.fresh'); if (f) setTimeout(() => f.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60); }
  },
  fib() { bindForm(t => act('write', t)); },
  caption() { bindForm(t => act('write', t)); },
  hive() { bindForm(t => act('write', t)); },
  cluelink() { feedSeen = ''; liveFeed(); bindForm(t => { act(S.isGiver ? 'clue' : 'guess', t); $('plInput').value = ''; }); },
  twinminds() { bindForm(t => act('write', t)); },
  splitclues() {
    feedSeen = ''; LIVE.splitclues();
    bindForm(t => { act('say', t); $('plInput').value = ''; });
    const f = $('tmVault');
    if (f) f.onsubmit = e => { e.preventDefault(); const c = $('tmCode').value.trim(); if (!/^\d{4}$/.test(c)) return Party.toast('The code is 4 digits'); act('code', c); $('tmCode').value = ''; };
  },
  triviarace() { $('plCard').querySelectorAll('[data-ans]').forEach(b => b.onclick = () => { act('answer', +b.dataset.ans); sfx.send(); }); },
  whosaid() {
    const f = $('plAnswers');
    if (f) f.onsubmit = e => { e.preventDefault(); const list = [...f.querySelectorAll('input')].map(i => i.value.trim()); if (!list.some(Boolean)) return Party.toast('Answer at least one question'); act('answers', list); sfx.send(); };
  },
};

// ---------- lobby / final ----------
function chipsHTML() {
  return S.players.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === S.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${S.isHost && p.id !== S.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('');
}
function settingsHTML() {
  const dis = S.isHost ? '' : 'disabled';
  return `<div class="sk-set">${Object.entries(S.options).map(([k, vals]) => `<h3>${LABELS[k] || k}</h3><div class="seg rc-seg">${(vals.every(x => typeof x === 'number' || x === 'auto' || x === 'all') ? [...vals].sort((a, b) => (typeof a === 'number') - (typeof b === 'number') || (a > b) - (a < b)) : vals).map(val => `<button data-set="${k}" data-val="${val}" class="${String(S.settings[k]) === String(val) ? 'on' : ''}" ${dis}>${optLabel(k, val)}</button>`).join('')}</div>`).join('')}
    ${S.isHost ? '' : '<p class="muted small">The host picks these.</p>'}</div>`;
}
function picturesHTML() {
  if (S.type !== 'caption') return '';
  const imgs = S.images || [];
  return `<h3>Your own pictures <small class="muted">(${imgs.length}/20)</small></h3>
    <div class="pl-thumbs">${imgs.map(id => `<span class="pl-thumb"><img src="/parlor-img/${encodeURIComponent(Party.gameId)}/${encodeURIComponent(id)}" alt="">${S.isHost ? `<button class="x" data-unimg="${esc(id)}" title="Remove">×</button>` : ''}</span>`).join('')}</div>
    ${S.isHost ? `<label class="btn ghost pl-upload">📷 Add pictures<input type="file" id="plFiles" accept="image/*" multiple hidden></label><p class="muted small">Your pictures are used first, then built-in scenes.</p>` : imgs.length ? '' : '<p class="muted small">The host can add the group\'s own pictures. Otherwise built-in scenes are used.</p>'}`;
}
function lobbyHTML() {
  const info = INFO[S.type];
  return `<div class="bg-lobby">
    <div class="glass bg-lobby-main">
      <h2>${info.emblem} ${esc(S.title)}</h2>
      <ul class="rc-how">${info.how.map(h => `<li>${esc(h)}</li>`).join('')}</ul>
      <p class="muted small">${S.min}–${S.settings.maxPlayers} players. Best with everyone on a call or in the same room.</p>
      ${picturesHTML()}
    </div>
    <div class="glass bg-lobby-side">
      ${Party.inviteHTML()}
      <div class="qz-pcount"><b>${S.players.length}</b> / ${S.settings.maxPlayers} players</div>
      <div class="qz-chips" id="plChips">${chipsHTML()}</div>
      <div id="botsBox"></div>
      ${settingsHTML()}
      ${Party.teamsHTML(S.teams)}
      ${S.isHost ? `<button class="btn primary wide shine" id="startBtn" ${S.players.filter(p => p.connected).length < S.min ? 'disabled' : ''}>${info.emblem} Start the game</button>
        ${S.players.length < S.min ? `<p class="muted small">You need at least ${S.min} players. Send the invite link!</p>` : ''}` : '<p class="muted">Waiting for the host to start…</p>'}
    </div></div>`;
}
function bindLobby() {
  const st = $('stage');
  st.querySelectorAll('[data-set]').forEach(b => b.onclick = () => Party.emit('pl:settings', { [b.dataset.set]: b.dataset.val }));
  st.querySelectorAll('[data-unimg]').forEach(b => b.onclick = () => act('unimg', b.dataset.unimg));
  st.querySelectorAll('[data-like]').forEach(b => b.onclick = () => { const [chain, idx] = b.dataset.like.split(':').map(Number); act('like', { chain, idx }); });
  if ($('startBtn')) $('startBtn').onclick = () => Party.emit('host:start');
  Party.bindTeams(st, (a, v) => act(a, v));
  const f = $('plFiles');
  if (f) f.onchange = async () => {
    for (const file of [...f.files].slice(0, 20)) {
      try {
        const url = await shrink(file);
        await new Promise(res => Party.socket.emit('pl:img', url, r => { if (r && r.error) Party.toast(r.error); res(); }));
      } catch { Party.toast('Could not read that picture'); }
    }
    f.value = '';
  };
}
// Pictures are shrunk in the browser before they are sent.
function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, 900 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = rej;
    img.src = url;
  });
}
function finalHTML() {
  const r = S.result, st = r.standings, badges = S.badges || {}, mine = st.find(s => s.id === S.me.id), b = mine && badges[mine.id], won = r.winners.includes(S.me.id);
  const tw = r.teams && r.teams[0];
  const champ = tw && r.winners.length ? `<div class="qz-champ" style="--tc:${tw.color}"><div class="crown">👑</div><small>${esc(S.title)} champions</small><h2>${r.teams.filter(t => t.place === 1).map(t => `${t.emoji} ${esc(t.name)}`).join(' & ')}</h2><span>${esc(r.teams.filter(t => t.place === 1).map(t => t.members.map(m => pName(m)).join(', ')).join(' · '))}${S.type === "triviarace" ? "" : ` · ${tw.score} points`}</span></div>`
    : r.winners.length ? `<div class="qz-champ"><div class="crown">👑</div><small>${esc(S.title)} champion</small><h2>${esc(st.filter(s => s.place === 1).map(s => s.name).join(' & '))}</h2><span>${st[0].score} points</span></div>` : '<div class="qz-champ none"><h2>No winner this time</h2></div>';
  const album = S.type === 'telephone' && S.chains ? `<div class="glass pl-album"><h3>📖 All the chains</h3>${S.chains.map(ch => `<div class="pl-album-chain"><h4>${esc(ch.owner)}'s chain</h4><div class="pl-chain row">${ch.entries.map(e => entryHTML(ch.chain, e, false, true)).join('')}</div></div>`).join('')}</div>` : '';
  return `<div class="qz-final">
    ${champ}
    ${Party.podiumHTML(st.slice(0, 3), x => `${x.score} pts`)}
    ${mine ? `<div class="qz-mine big ${won ? 'won' : ''}">${won ? `<div class="qz-youwon">🏆 You won ${esc(S.title)}!</div>` : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      <div class="qz-mine-sub">${mine.score} points${b ? ' · ' + titleChip(b) : ''}</div>
      ${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${S.isHost ? `<button class="btn primary shine" id="startBtn">${INFO[S.type].emblem} Play again</button>` : '<p class="muted">Waiting for the host to start a new game…</p>'}</div>
    ${album}
    ${Party.teamResultsHTML(r, S.me.id)}
    ${S.isHost ? `<div class="glass rc-host-set">${settingsHTML()}<div id="botsBox"></div>${picturesHTML()}${Party.teamsHTML(S.teams)}</div>` : S.teams && S.teams.mode === 'pick' ? `<div class="glass rc-host-set">${Party.teamsHTML(S.teams)}</div>` : ''}
    <div class="glass qz-results"><h3>Final scores</h3><table class="qz-table"><thead><tr><th>#</th><th>Player</th><th>Points</th></tr></thead><tbody>
      ${st.map(x => `<tr class="${x.id === S.me.id ? 'me' : ''}"><td>${x.place <= 3 && x.score > 0 ? MEDAL[x.place - 1] : x.place}</td><td>${avatar(x)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td><td>${x.score}</td></tr>`).join('')}
      </tbody></table>
      <p class="muted small">${S.counted ? `Wins and podiums are saved to the ${esc(S.title)} Hall of Fame.` : 'Play with 2 or more players to count toward the Hall of Fame.'} <a href="/leaderboard#${S.type}" target="_blank">🏆 Hall of Fame</a></p></div>
  </div>`;
}

// ---------- timer ----------
setInterval(() => {
  if (!S || !S.deadline || S.phase === 'lobby' || S.phase === 'final') return;
  const left = Math.max(0, S.deadline - Party.now()), secs = Math.ceil(left / 1000);
  // a drawing still on the board is handed in just before time runs out
  if (board && !autoSent && S.phase === 'draw' && left < 1700) { autoSent = true; act('submit', board.result()); board.lock(); }
  const el = $('plTimer'); if (!el) return;
  el.style.setProperty('--p', (left / (S.phaseMs || 1)).toFixed(3));
  const urgent = !['reveal', 'replay'].includes(S.phase) && secs <= 5;
  el.classList.toggle('low', urgent);
  $('plSecs').textContent = secs;
  if (urgent && secs !== lastTick && secs > 0) { lastTick = secs; sfx.tick(); }
}, 100);

Party.kickHandler();
(async () => {
  let info = {};
  try { info = await (await fetch(`/api/quiz/${encodeURIComponent(Party.gameId)}/info`)).json(); } catch {}
  const it = INFO[info.type] || { emblem: '🎉', name: 'Party Games' };
  Party.boot({ name: it.name, emblem: it.emblem, stage: () => $('stage'), onState: (v, p) => { onState(v, p); BotsUI.mount($('botsBox'), v.botInfo, v.isHost, Party.socket); } });
})();
