// Liar's Dice client: the table, your hidden dice, the bid controls and the reveal.
let S = null, stageKey = '', bidN = 1, bidF = 2, lastTurn = null, lastTick = -1, dealerMounted = false;

const sfx = {
  roll: () => { for (let i = 0; i < 8; i++) Party.tone(180 + Math.random() * 260, 0.04, 'square', 0.025, i * 0.045); },
  bid: () => Party.tone(660, 0.08, 'triangle', 0.06),
  turn: () => { Party.tone(523, 0.1, 'triangle', 0.07); Party.tone(784, 0.14, 'triangle', 0.07, 0.09); },
  liar: () => [392, 330, 262].forEach((f, i) => Party.tone(f, 0.16, 'sawtooth', 0.05, i * 0.09)),
  lose: () => Party.tone(150, 0.3, 'sawtooth', 0.05),
  tick: () => Party.tone(880, 0.04, 'square', 0.03),
};
const PIPS = { 1: [[50, 50]], 2: [[28, 28], [72, 72]], 3: [[26, 26], [50, 50], [74, 74]], 4: [[28, 28], [72, 28], [28, 72], [72, 72]], 5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]], 6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]] };
const die = (f, cls = '') => `<svg class="dc-die ${cls}" viewBox="0 0 100 100"><rect x="4" y="4" width="92" height="92" rx="20"/>${f ? PIPS[f].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${f === 1 ? 13 : 9.5}"/>`).join('') : '<text x="50" y="66">?</text>'}</svg>`;
const pName = id => { const p = S.players.find(x => x.id === id); return p ? p.name : '?'; };
const matches = f => S.last && (f === S.last.bid.f || (S.settings.wild && f === 1));

function onState(v, prev) {
  S = v;
  $('dcRound').textContent = v.phase === 'lobby' ? 'Lobby' : v.phase === 'final' ? 'Results' : `Round ${v.round} · ${v.total} dice`;
  const key = v.phase === 'lobby' ? 'lobby' : v.phase === 'final' ? 'final' : 'table';
  if (key !== stageKey) { stageKey = key; dealerMounted = false; render(); } else if (key === 'table') updateTable(prev); else if (key === 'lobby') updateLobby();
  if (prev) {
    if (v.phase === 'bid' && prev.round !== v.round) sfx.roll();
    if (v.phase === 'bid' && v.turn === v.me.id && lastTurn !== v.me.id) sfx.turn();
    if (v.bid && (!prev.bid || prev.bid.n !== v.bid.n || prev.bid.f !== v.bid.f)) sfx.bid();
    if (v.phase === 'reveal' && prev.phase !== 'reveal') { sfx.liar(); if (v.last && v.last.loser === v.me.id) setTimeout(sfx.lose, 600); }
    if (prev.phase !== 'final' && v.phase === 'final' && v.result) {
      const w = v.result.standings[0];
      Party.announce({ small: "Liar's Dice champion", name: w ? w.name : '', sub: w ? 'last one with dice' : '', mine: v.result.winners.includes(v.me.id) });
    }
  }
  lastTurn = v.turn;
}

function render() {
  const st = $('stage');
  if (stageKey === 'lobby') { st.innerHTML = lobbyHTML(); bindLobby(); return; }
  if (stageKey === 'final') { st.innerHTML = finalHTML(); bindLobby(); return; }
  st.innerHTML = `<div class="dc-room">
    <div class="dc-table"><div class="dc-felt"><div class="dc-dealer" id="dcDealer"></div><div class="dc-center" id="dcCenter"></div></div><div id="dcSeats"></div></div>
    <div class="dc-panel glass" id="dcPanel"></div>
    <aside class="dc-log glass"><h3>Bids this round</h3><div id="dcBids"></div><h3>Table talk</h3><div id="dcMsgs"></div></aside>
  </div>`;
  updateTable(null);
}
function updateTable() {
  if (!dealerMounted && $('dcDealer')) { Dealer.mount($('dcDealer')); dealerMounted = true; }
  const talk = [...S.msgs].reverse().find(m => m.who === 'dealer');
  Dealer.update({ settings: S.settings, speech: talk, serverTime: S.serverTime });
  // seats around the table, you at the bottom
  const seats = S.seats, n = seats.length, mi = Math.max(0, seats.findIndex(s => s.id === S.me.id));
  $('dcSeats').innerHTML = seats.map((s, i) => {
    const a = Math.PI / 2 + ((i - mi) / n) * Math.PI * 2, x = 50 + Math.cos(a) * 44, y = 50 + Math.sin(a) * 40;
    const dice = s.out ? '<span class="dc-out">out</span>' : s.dice ? s.dice.map(f => die(f, S.phase === 'reveal' && matches(f) ? 'hit' : '')).join('') : Array.from({ length: s.count }, () => die(0, 'cup')).join('');
    const bid = S.bid && S.bid.by === s.id && S.phase === 'bid' ? `<span class="dc-said">${S.bid.n} × ${die(S.bid.f, 'mini')}</span>` : '';
    return `<div class="dc-seat ${s.turn ? 'turn' : ''} ${s.out ? 'gone' : ''} ${s.id === S.me.id ? 'me' : ''} ${s.connected || s.bot ? '' : 'off'}" style="left:${x}%;top:${y}%">
      ${bid}${avatar(s)}<b>${esc(s.name)}</b><div class="dc-dice">${dice}</div><small>${s.out ? '' : `${s.count} ${s.count === 1 ? 'die' : 'dice'}`}</small></div>`;
  }).join('');
  // center: the bid, or the reveal
  const c = $('dcCenter');
  if (S.phase === 'reveal' && S.last) {
    const L = S.last, ok = L.kind === 'liar' ? L.have >= L.bid.n : L.have === L.bid.n;
    c.innerHTML = `<div class="dc-reveal"><small>${esc(pName(L.caller))} called ${L.kind === 'spot' ? '🎯 SPOT ON' : '🤥 LIAR'} on</small>
      <div class="dc-bid">${L.bid.n} × ${die(L.bid.f)}</div>
      <b class="dc-have">There ${L.have === 1 ? 'is' : 'are'} ${L.have}</b>
      <span>${L.kind === 'liar' ? (ok ? 'The bid was true!' : 'It was a lie!') : ok ? 'Exactly right!' : 'Not exact!'} ${esc(pName(L.loser))} loses a die${L.gainer ? `, ${esc(pName(L.gainer))} wins one back` : ''}.</span></div>`;
  } else {
    c.innerHTML = S.bid ? `<div class="dc-current"><small>${esc(pName(S.bid.by))} bids at least</small><div class="dc-bid">${S.bid.n} × ${die(S.bid.f)}</div><span>${S.total} dice on the table${S.settings.wild ? ' · ones are wild' : ''}</span></div>`
      : `<div class="dc-current"><small>New round</small><b>${esc(pName(S.turn))} opens the bidding</b><span>${S.total} dice on the table${S.settings.wild ? ' · ones are wild' : ''}</span></div>`;
  }
  panel();
  $('dcBids').innerHTML = S.bids.length ? S.bids.map(b => `<div class="dc-b">${esc(pName(b.by))}<span>${b.n} × ${die(b.f, 'mini')}</span></div>`).join('') : '<p class="muted small">No bids yet.</p>';
  const box = $('dcMsgs');
  box.innerHTML = S.msgs.slice(-14).map(m => `<div class="sk-m ${m.who === 'dealer' ? 'reveal' : 'sys'}">${m.who === 'dealer' ? `<b>${S.settings.dealer === 'raprap' ? 'Raprap' : 'Lyra'}</b> ` : ''}${esc(m.text)}</div>`).join('');
  box.scrollTop = box.scrollHeight;
}
// your dice and the bid controls
function panel() {
  const p = $('dcPanel'), me = S.seats.find(s => s.id === S.me.id);
  if (!me || me.out) { p.innerHTML = `<div class="dc-watch">${me ? '💀 You are out of dice. Stay and watch who wins!' : '👀 You are watching this game. Sit down in the lobby to play the next one.'}</div><div class="dc-timer" id="dcTimer"></div>`; return; }
  const myTurn = S.turn === S.me.id && S.phase === 'bid';
  const faces = S.settings.wild ? [2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
  // keep the picked bid legal
  if (S.bid) {
    if (!faces.includes(bidF)) bidF = faces[0];
    const minN = f => (f > S.bid.f ? S.bid.n : S.bid.n + 1);
    if (bidN < minN(bidF)) bidN = minN(bidF);
  }
  if (bidN > S.total) bidN = S.total;
  if (bidN < 1) bidN = 1;
  const legal = !S.bid || bidN > S.bid.n || (bidN === S.bid.n && bidF > S.bid.f);
  const mine = me.dice || [];
  p.innerHTML = `<div class="dc-mine"><small>Your dice (only you can see them)</small><div>${mine.map(f => die(f, (S.phase === 'reveal' && matches(f)) ? 'hit' : '')).join('')}</div></div>
    ${myTurn ? `<div class="dc-controls">
      <div class="dc-count"><button class="btn" data-n="-1">−</button><b>${bidN}</b><button class="btn" data-n="1">+</button><small>dice</small></div>
      <div class="dc-faces">${faces.map(f => `<button class="dc-face ${bidF === f ? 'on' : ''}" data-f="${f}">${die(f)}</button>`).join('')}</div>
      <div class="dc-acts"><button class="btn primary" id="dcBid" ${legal ? '' : 'disabled'}>Bid ${bidN} × ${die(bidF, 'mini')}</button>
        ${S.bid ? `<button class="btn danger" id="dcLiar">🤥 Liar!</button>${S.settings.spot ? '<button class="btn" id="dcSpot">🎯 Spot on</button>' : ''}` : ''}</div>
    </div>` : `<div class="dc-wait">${S.phase === 'reveal' ? 'Revealing…' : `Waiting for <b>${esc(pName(S.turn))}</b>…`}</div>`}
    <div class="dc-timer" id="dcTimer"></div>`;
  p.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { bidN = Math.max(1, Math.min(S.total, bidN + +b.dataset.n)); panel(); });
  p.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { bidF = +b.dataset.f; panel(); });
  if ($('dcBid')) $('dcBid').onclick = () => Party.emit('dc:act', { a: 'bid', n: bidN, f: bidF });
  if ($('dcLiar')) $('dcLiar').onclick = () => Party.emit('dc:act', { a: 'liar' });
  if ($('dcSpot')) $('dcSpot').onclick = () => Party.emit('dc:act', { a: 'spot' });
}

// ---------- lobby / final ----------
function seatListHTML() {
  const seated = S.players.filter(p => p.seated), watching = S.players.filter(p => !p.seated);
  return `<div class="dc-list">${seated.map(p => `<span class="qz-chip ${p.connected ? '' : 'off'} ${p.id === S.me.id ? 'me' : ''}">${avatar(p)}${esc(p.name)}${S.isHost && p.id !== S.me.id ? `<button class="x" data-kick="${esc(p.id)}" title="Remove">×</button>` : ''}</span>`).join('')}
    ${Array.from({ length: Math.max(0, S.seatsMax - seated.length) }, () => '<span class="qz-chip dc-empty">🪑 empty seat</span>').join('')}</div>
    ${watching.length ? `<p class="muted small">Watching: ${watching.map(p => esc(p.name)).join(', ')}</p>` : ''}`;
}
function settingsHTML() {
  const s = S.settings, dis = S.isHost ? '' : 'disabled';
  const seg = (key, opts) => `<div class="seg rc-seg">${opts.map(([val, label]) => `<button data-set="${key}" data-val="${val}" class="${String(s[key]) === String(val) ? 'on' : ''}" ${dis}>${label}</button>`).join('')}</div>`;
  return `<div class="sk-set" id="dcSet">
    <h3>Dice each</h3>${seg('dice', [[3, '3'], [4, '4'], [5, '5'], [6, '6']])}
    <h3>Ones are wild</h3>${seg('wild', [[true, 'Yes<small>count as any face</small>'], [false, 'No']])}
    <h3>"Spot on" calls</h3>${seg('spot', [[true, 'On'], [false, 'Off']])}
    <h3>Turn time</h3>${seg('turnTime', [[20, '20s'], [30, '30s'], [45, '45s']])}
    <h3>Dealer</h3>${seg('dealer', [['lyra', 'Lyra'], ['raprap', 'Raprap']])}
    ${S.isHost ? `<h3>Bots</h3><div class="dc-botrow"><button class="btn" data-bots="1">+1 bot</button><button class="btn" data-bots="8">Fill seats</button><button class="btn ghost" data-bots="clear">Remove bots</button></div>
      <div class="seg rc-seg">${['easy', 'normal', 'hard'].map(k => `<button data-skill data-val="${k}" class="${S.botSkill === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>` : ''}
  </div>`;
}
function lobbyHTML() {
  const me = S.players.find(p => p.id === S.me.id);
  const seated = S.players.filter(p => p.seated).length;
  return `<div class="bg-lobby">
    <div class="glass bg-lobby-main">
      <h2>🎲 Liar's Dice</h2>
      <ul class="rc-how">
        <li>Everyone rolls their dice in secret. Only you can see yours.</li>
        <li>On your turn, raise the bid: "at least <b>N</b> dice on the whole table show <b>this face</b>". Raise the number, or keep it and pick a higher face.</li>
        <li>Think the last bid is too high? Call <b>🤥 Liar!</b> All dice are shown. If the bid was true, you lose a die; if not, the bidder does.</li>
        <li>${S.settings.wild ? '<b>Ones are wild:</b> they count as every face.' : 'Ones count only as ones.'} ${S.settings.spot ? 'Call <b>🎯 Spot on</b> if you think the bid is exactly right: get it right and the bidder loses a die and you win one back.' : ''}</li>
        <li>Lose all your dice and you're out. The last player with dice wins.</li>
      </ul>
      <div class="dc-demo">${[3, 5, 1, 6, 2].map((f, i) => die(f, 'demo" style="--i:' + i)).join('')}</div>
    </div>
    <div class="glass bg-lobby-side">
      ${Party.inviteHTML()}
      <div class="qz-pcount"><b>${seated}</b> / ${S.seatsMax} at the table</div>
      <div id="dcList">${seatListHTML()}</div>
      ${me ? (me.seated ? '<button class="btn ghost wide" id="dcStand">👀 Just watch</button>' : `<button class="btn wide" id="dcSit" ${seated >= S.seatsMax ? 'disabled' : ''}>🪑 Take a seat</button>`) : ''}
      ${settingsHTML()}
      ${S.isHost ? `<button class="btn primary wide shine" id="startBtn" ${seated < 2 ? 'disabled' : ''}>🎲 Roll the dice</button>
        ${seated < 2 ? '<p class="muted small">You need 2 or more at the table. Invite friends or add a bot.</p>' : ''}` : '<p class="muted">Waiting for the host to start…</p>'}
    </div></div>`;
}
function updateLobby() { $('stage').innerHTML = lobbyHTML(); bindLobby(); }
function bindLobby() {
  const st = $('stage');
  st.querySelectorAll('[data-set]').forEach(b => b.onclick = () => Party.emit('dc:settings', { [b.dataset.set]: b.dataset.val }));
  st.querySelectorAll('[data-skill]').forEach(b => b.onclick = () => Party.emit('dc:bots', { skill: b.dataset.val }));
  st.querySelectorAll('[data-bots]').forEach(b => b.onclick = () => Party.emit('dc:bots', b.dataset.bots === 'clear' ? { clear: true } : { add: +b.dataset.bots }));
  if ($('dcSit')) $('dcSit').onclick = () => Party.emit('dc:sit', true);
  if ($('dcStand')) $('dcStand').onclick = () => Party.emit('dc:sit', false);
  if ($('startBtn')) $('startBtn').onclick = () => Party.emit('host:start');
}
function finalHTML() {
  const r = S.result, st = r.standings, badges = S.badges || {}, mine = st.find(s => s.id === S.me.id), b = mine && badges[mine.id], won = r.winners.includes(S.me.id);
  const me = S.players.find(p => p.id === S.me.id);
  return `<div class="qz-final">
    <div class="qz-champ"><div class="crown">👑</div><small>Liar's Dice champion</small><h2>${esc(st[0] ? st[0].name : '')}</h2><span>last one with dice</span></div>
    ${Party.podiumHTML(st.slice(0, 3), x => ord(x.place))}
    ${mine ? `<div class="qz-mine big ${won ? 'won' : ''}">${won ? "<div class=\"qz-youwon\">🏆 You won Liar's Dice!</div>" : `You finished <b>${ord(mine.place)}</b> of ${st.length}`}
      ${b ? `<div class="qz-mine-sub">${titleChip(b)}</div>` : ''}${b && b.promoted ? `<div class="qz-promo">⬆ New title unlocked: <b>${esc(b.promoted)}</b></div>` : ''}</div>` : ''}
    <div class="rc-again">${S.isHost ? '<button class="btn primary shine" id="startBtn">🎲 Play again</button>' : '<p class="muted">Waiting for the host to start a new game…</p>'}
      ${me ? (me.seated ? '<button class="btn ghost" id="dcStand">👀 Watch the next one</button>' : '<button class="btn" id="dcSit">🪑 Sit for the next one</button>') : ''}</div>
    ${S.isHost ? `<div class="glass rc-host-set">${seatListHTML()}${settingsHTML()}</div>` : ''}
    <div class="glass qz-results"><h3>Final standings</h3><table class="qz-table"><thead><tr><th>#</th><th>Player</th></tr></thead><tbody>
      ${st.map(x => `<tr class="${x.id === S.me.id ? 'me' : ''}"><td>${x.place <= 3 ? MEDAL[x.place - 1] : x.place}</td><td>${avatar(x)} <b>${esc(x.name)}</b> ${titleChip(badges[x.id])}</td></tr>`).join('')}
      </tbody></table>
      <p class="muted small">${S.counted ? "Wins are saved to the Liar's Dice Hall of Fame. Bots don't count." : 'Play with 2 or more people to count toward the Hall of Fame (bots don\'t count).'} <a href="/leaderboard#dice" target="_blank">🏆 Hall of Fame</a></p></div>
  </div>`;
}

setInterval(() => {
  if (!S || stageKey !== 'table' || !S.deadline) return;
  const el = $('dcTimer'); if (!el) return;
  const left = Math.max(0, S.deadline - Party.now()), secs = Math.ceil(left / 1000);
  if (S.phase !== 'bid') { el.innerHTML = ''; return; }
  const mine = S.turn === S.me.id;
  el.innerHTML = `<i style="width:${Math.min(100, left / (S.settings.turnTime * 10)).toFixed(1)}%"></i><span>${mine ? 'Your turn' : esc(pName(S.turn))} · ${secs}s</span>`;
  el.classList.toggle('low', secs <= 5);
  if (mine && secs <= 5 && secs !== lastTick && secs > 0) { lastTick = secs; sfx.tick(); }
}, 200);

Party.kickHandler();
Party.boot({ name: "Liar's Dice", emblem: '🎲', stage: () => $('stage'), onState });
