/* ================= Haste Casino · table client =================
 * Renders incrementally: DOM nodes for seats, cards and bets persist between
 * updates, and differences between the previous and current state drive the
 * animations (deal, flip, muck, chips to pot, pot to winner).
 */

// Seat positions (% of the table box). Index 0 = bottom centre (you), then clockwise.
const POS_WIDE = [[50, 101], [17, 93], [1, 58], [8, 13], [33, -4], [67, -4], [92, 13], [99, 58], [83, 93]];
const POS_TALL = [[50, 101], [19, 88], [14, 60], [15, 27], [33, 3], [67, 3], [85, 27], [86, 60], [81, 88]];
const tallMQ = matchMedia('(max-width: 860px)');
const POS = () => tallMQ.matches ? POS_TALL : POS_WIDE;
const CENTER = [50, 50];


// ================= DOM scaffolding =================
const seatsEl = $('seats');
const seatEls = [], betEls = [];
for (let i = 0; i < 9; i++) {
  const el = document.createElement('div');
  el.className = 'seat vacant';
  el.innerHTML = `
    <div class="hole"></div>
    <div class="pod hidden">
      <div class="avatar"><svg viewBox="0 0 50 50"><circle cx="25" cy="25" r="24" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg><span class="ini"></span></div>
      <div class="info"><div class="nm"></div><div class="st"></div></div><span class="medal-slot"></span>
    </div>
    <div class="act-tag hidden"></div>
    <button class="btn sit">＋ Sit</button>`;
  el.querySelector('.sit').onclick = () => openSit(i);
  seatsEl.appendChild(el);
  seatEls.push(el);
  const b = document.createElement('div');
  b.className = 'bet gone';
  b.innerHTML = '<span class="chipstack"><i></i><i></i></span><span class="amt"></span>';
  seatsEl.appendChild(b);
  betEls.push(b);
}
const q = (i, sel) => seatEls[i].querySelector(sel);
const seatBox = i => seatEls[i], seatAnchor = i => q(i, '.pod');
Dealer.mount($('dealerSpot'));

// ================= main render =================

function tagFor(p, h) {
  if (h && h.done && p.won > 0) return ['+' + fmt(p.won), 't-win'];
  if (h && p.inHand && p.lastAction) {
    const a = p.lastAction.toLowerCase();
    const cls = a.startsWith('all') ? 't-allin' : a.startsWith('fold') ? 't-fold' : a.startsWith('check') ? 't-check'
      : a.startsWith('call') ? 't-call' : a.startsWith('bet') ? 't-bet' : a.startsWith('raise') ? 't-raise' : '';
    return [p.lastAction, cls];
  }
  if (!p.connected) return ['Offline', ''];
  if (p.sittingOut) return ['Sitting out', ''];
  if (p.stack === 0 && !p.inHand) return ['Busted', ''];
  if (h && !p.inHand) return ['Next hand', ''];
  return ['', ''];
}

function render() {
  const st = S, prev = P, h = st.hand, ph = prev && prev.hand;
  if (st.me && !photoSent) { photoSent = true; if (!st.me.photo) sendSavedPhoto(); }
  const me = st.me || {};
  const first = !prev;
  const newHand = !!h && (!ph || prev.handNumber !== st.handNumber);
  const sameHand = !!h && !!ph && prev.handNumber === st.handNumber;
  const justDone = !!h && h.done && !(sameHand && ph.done);
  const pos = POS();
  const offset = me.seat >= 0 ? me.seat : 0;
  const visPos = i => pos[(i - offset + 9) % 9];
  const deck = pointOf($('deckPoint'));
  const potPt = pointOf($('pot'));

  $('stakes').textContent = `NLH ${fmt(st.settings.sb)}/${fmt(st.settings.bb)}`;
  $('handNo').textContent = st.handNumber ? `Hand #${st.handNumber}` : '';
  Dealer.update(st);
  renderRankPill(st);
  showRankChanges(st);

  // ---- collect info about chip movements this update ----
  let collected = false;
  const winners = [];

  // deal order (for new-hand animation)
  const dealOrder = [];
  if (h) for (let k = 1; k <= 9; k++) { const s = (st.dealer + k) % 9; if (st.seats[s] && st.seats[s].inHand) dealOrder.push(s); }

  // winning cards
  const winCards = new Set();
  if (h && h.done && h.results) for (const r of h.results) (r.cards || []).forEach(c => winCards.add(c));

  st.seats.forEach((p, i) => {
    const el = seatEls[i], pp = prev && prev.seats[i] && p && prev.seats[i].id === p.id ? prev.seats[i] : null;
    const [x, y] = visPos(i);
    el.style.left = x + '%'; el.style.top = y + '%';
    const [bx, by] = lerp([x, y], CENTER, y < 20 ? .5 : .42);
    betEls[i].style.left = bx + '%'; betEls[i].style.top = by + '%';

    const hole = q(i, '.hole'), pod = q(i, '.pod'), tag = q(i, '.act-tag'), sit = q(i, '.sit');
    if (!p) {
      el.className = 'seat vacant';
      pod.classList.add('hidden'); tag.classList.add('hidden');
      sit.classList.toggle('hidden', me.seat >= 0 || !!me.watching);
      hole.innerHTML = ''; delete hole.dataset.hand;
      el._id = null;
      betEls[i].classList.add('gone'); betEls[i]._bet = 0;
      return;
    }
    sit.classList.add('hidden'); pod.classList.remove('hidden'); tag.classList.remove('hidden');
    const isMe = p.id === me.id;
    const isWinner = h && h.done && p.won > 0;
    el.className = ['seat', isMe ? 'me' : '', h && h.toAct === i ? 'turn' : '', p.folded ? 'folded' : '',
      (!p.inHand && (p.sittingOut || p.stack === 0)) ? 'out' : '', isWinner ? 'winner' : '', p.connected ? '' : 'offline'].join(' ');

    // identity
    if (el._id !== p.id || el._name !== p.name) {
      el._id = p.id; el._name = p.name;
      q(i, '.nm').textContent = p.name;
      q(i, '.ini').textContent = initials(p.name);
      q(i, '.avatar').style.setProperty('--h', hue(p.name));
      q(i, '.st')._v = undefined;
    }
    if (el._photo !== (p.photo || 0) || el._photoId !== p.id) {
      el._photo = p.photo || 0; el._photoId = p.id;
      const av = q(i, '.avatar');
      av.classList.toggle('has-photo', !!p.photo);
      av.style.backgroundImage = p.photo ? `url("/seat-photo/${encodeURIComponent(st.id)}/${i}?v=${p.photo}")` : '';
    }
    if (p.rank && el._mmr !== p.rank.mmr) {
      el._mmr = p.rank.mmr;
      q(i, '.medal-slot').innerHTML = medalSVG(p.rank, 18);
      q(i, '.avatar').style.setProperty('--tc', p.rank.color);
    }
    let ht = pod.querySelector('.host-tag');
    if (p.isHost && !ht) { ht = document.createElement('span'); ht.className = 'host-tag'; ht.textContent = 'HOST'; pod.appendChild(ht); }
    if (!p.isHost && ht) ht.remove();

    // stack (winners count up once chips arrive)
    const stEl = q(i, '.st');
    if (p.allIn && p.stack === 0 && h && !h.done) { stEl.textContent = 'ALL IN'; stEl._v = 0; }
    else tween(stEl, p.stack, { delay: isWinner && justDone && !first ? 1050 : 0, dur: isWinner ? 900 : 400 });

    // action tag
    const [tt, tc] = tagFor(p, h);
    const best = h && p.bestHand && !p.folded && p.cards[0] !== 'back' ? p.bestHand : '';
    const text = tt || best;
    const cls = tt ? tc : best ? 't-hand' : '';
    if (tag.textContent !== text) {
      tag.textContent = text;
      tag.className = 'act-tag ' + cls;
      if (text && !first) { tag.classList.remove('pop'); void tag.offsetWidth; tag.classList.add('pop'); }
    } else tag.className = 'act-tag ' + cls;

    // hole cards
    const handKey = h && p.inHand ? String(st.handNumber) : '';
    if (hole.dataset.hand !== handKey) {
      const old = [...hole.children];
      if (old.length && !handKey) old.forEach(c => flyOut(c, deck, { dur: 350 }).onfinish = () => c.remove());
      else hole.innerHTML = '';
      hole.dataset.hand = handKey;
      if (handKey) {
        const animate = newHand && !first;
        p.cards.forEach((code, k) => {
          const c = makeCard(code);
          hole.appendChild(c);
          if (animate) {
            const idx = k * dealOrder.length + Math.max(0, dealOrder.indexOf(i));
            const delay = 250 + idx * 110;
            flyIn(c, deck, { delay, rotate: -200 });
            setTimeout(sfx.card, delay);
            if (code !== 'back') flipUp(c, delay + 520 + k * 80);
          } else if (code !== 'back') c.classList.remove('down');
        });
      }
    } else if (handKey) {
      [...hole.children].forEach((c, k) => {
        const code = p.cards[k];
        if (code && code !== 'back' && c.dataset.code !== code) { setFace(c, code); flipUp(c, 120 + k * 120); }
      });
      // muck: other players' cards fly to the centre when they fold
      if (p.folded && pp && !pp.folded && !isMe) [...hole.children].forEach((c, k) => flyOut(c, deck, { delay: k * 60 }));
    }
    // showdown highlight
    [...hole.children].forEach(c => {
      const code = c.dataset.code;
      c.classList.toggle('win', !!(code && winCards.has(code)));
      c.classList.toggle('dim', !!(h && h.done && winCards.size && code && !winCards.has(code) && !c.classList.contains('down')));
    });

    // bets & chip flights
    const betEl = betEls[i];
    const bet = h && !h.done ? p.bet : 0;
    const prevBet = betEl._bet || 0;
    const seatPt = () => pointOf(pod);
    if (!first && sameHand && pp) {
      const contributed = pp.stack - (p.stack - (h.done ? p.won : 0));
      if (bet > prevBet) flyChips(seatPt(), pointOf(betEl), { n: Math.min(4, 1 + Math.floor((bet - prevBet) / (st.settings.bb * 3))), dur: 380 });
      else if (bet === 0 && prevBet > 0) { collected = true; flyChips(pointOf(betEl), potPt, { n: 3, dur: 450, delay: contributed > 0 ? 250 : 0 }); }
      if (bet === 0 && contributed > 0) { collected = true; flyChips(seatPt(), potPt, { n: 2, dur: 520 }); }
    }
    betEl._bet = bet;
    if (bet > 0) {
      betEl.classList.remove('gone');
      const amt = betEl.querySelector('.amt');
      tween(amt, bet, { dur: 300 });
      betEl.querySelector('.chipstack').innerHTML = '<i></i>'.repeat(Math.min(4, 1 + Math.floor(Math.log10(Math.max(1, bet / st.settings.bb)) * 2)));
    } else betEl.classList.add('gone');

    if (isWinner && justDone && !first) winners.push(i);
  });

  // ---- board ----
  const slots = [...$('board').children];
  let newIdx = 0;
  slots.forEach((slot, k) => {
    const code = h ? h.board[k] : null;
    let c = slot.firstElementChild;
    if (code && (!c || c.dataset.code !== code)) {
      slot.innerHTML = '';
      c = makeCard(code);
      slot.appendChild(c);
      if (!first && sameHand) {
        const delay = (collected ? 450 : 80) + newIdx * 170;
        flyIn(c, deck, { delay, dur: 380, rotate: 0 });
        setTimeout(sfx.card, delay);
        flipUp(c, delay + 330);
        newIdx++;
      } else c.classList.remove('down');
    } else if (!code && c && !c._leaving) {
      c._leaving = true;
      flyOut(c, deck, { delay: k * 40, dur: 380 }).onfinish = () => c.remove();
    }
    if (c && code) {
      c.classList.toggle('win', winCards.has(code));
      c.classList.toggle('dim', !!(h && h.done && winCards.size && !winCards.has(code)));
    }
  });

  // ---- pot ----
  const potEl = $('pot'), potAmt = $('potAmt');
  const potVal = h ? (h.done ? h.pot : h.potBehind) : 0;
  $('potChips').innerHTML = '<i></i>'.repeat(Math.min(4, 1 + Math.floor(potVal / (st.settings.bb * 15))));
  const potDelay = collected ? 520 : 0;
  setTimeout(() => {
    potEl.classList.toggle('empty', !potVal);
    if (collected && potVal) { potEl.classList.remove('bump'); void potEl.offsetWidth; potEl.classList.add('bump'); }
  }, potDelay);
  tween(potAmt, potVal, { delay: potDelay, dur: 350, prefix: 'Pot ' });

  // ---- winners: pot flies to them ----
  if (winners.length) {
    const d = collected ? 650 : 350;
    winners.forEach((i, k) => flyChips(potPt, pointOf(q(i, '.pod')), { n: 6, delay: d + k * 150, dur: 650, sound: k === 0 }));
    setTimeout(() => { potEl.classList.add('empty'); if (winners.some(i => st.seats[i].id === me.id)) sfx.win(); }, d + 600);
  }

  // ---- action sounds ----
  if (!first && h && h.lastAct && (!sameHand || !ph.lastAct || ph.lastAct.n !== h.lastAct.n)) {
    const a = h.lastAct.text.toLowerCase();
    if (a.startsWith('check')) sfx.check();
    else if (a.startsWith('fold')) sfx.fold();
    else if (a.startsWith('all')) sfx.allin();
  }

  // ---- result banner ----
  const res = $('result');
  const resHTML = h && h.results ? h.results.map(r =>
    `🏆 ${esc(r.winners.join(' & '))} win${r.winners.length > 1 ? '' : 's'} ${fmt(r.amount)}${r.hand ? ' · ' + esc(r.hand) : ''}`).join('<br>') : '';
  if (res.innerHTML !== resHTML) res.innerHTML = resHTML;

  // ---- dealer button ----
  const dbtn = $('dealerBtn');
  if (h && st.dealer >= 0) {
    const [x, y] = visPos(st.dealer);
    const [dx, dy] = lerp([x + (x <= 50 ? 9 : -9), y], CENTER, .3);
    dbtn.style.left = dx + '%'; dbtn.style.top = dy + '%';
    dbtn.classList.remove('hidden');
  }

  renderBanner();
  renderGallery();
  askPlayOrWatch();
  renderTopButtons();
  renderDock(newHand);
  renderMsgs();
}

function renderBanner() {
  const st = S, h = st.hand, banner = $('banner');
  const seated = st.seats.filter(Boolean).length;
  let html = '';
  if (!st.running || (st.paused && !h)) {
    html = st.isHost
      ? `<span>${seated < 2 ? 'Waiting for at least 2 players… send the invite link!' : `${seated} players seated. Ready?`}</span>
         <button class="btn primary shine" onclick="socket.emit('host:start')" ${seated < 2 ? 'disabled' : ''}>⚡ ${st.paused ? 'Resume' : 'Deal me in'}</button>`
      : `<span>⏳ Waiting for the host to start…</span>`;
  } else if (!h && st.seats.filter(p => p && p.stack > 0 && !p.sittingOut).length < 2) {
    html = '<span>Waiting for more players with chips…</span>';
  }
  if (!html) banner.classList.add('hidden');
  else { if (banner.innerHTML !== html) banner.innerHTML = html; banner.classList.remove('hidden'); }
}

function renderTopButtons() {
  const st = S, me = st.me || {};
  const mine = me.seat >= 0 ? st.seats[me.seat] : null;
  $('settingsBtn').classList.toggle('hidden', !st.isHost);
  $('standBtn').classList.toggle('hidden', !mine);
  $('rebuyBtn').classList.toggle('hidden', !mine);
  $('sitOutBtn').classList.toggle('hidden', !mine);
  if (mine) $('sitOutBtn').textContent = mine.sittingOut ? "▶ I'm back" : '⏸ Sit out';
  $('soundBtn').textContent = prefs.sound ? '🔊' : '🔇';
}

// ================= action dock =================
let wasMyTurn = false, raiseTouched = false;
function renderDock(newHand) {
  const st = S, h = st.hand, me = st.me || {};
  const legal = me.legal;
  const mine = me.seat >= 0 ? st.seats[me.seat] : null;
  const myTurn = !!legal;
  if (newHand) ['preFold', 'preCheck', 'preCall'].forEach(id => $(id).checked = false);

  const canPre = !myTurn && h && !h.done && mine && mine.inHand && !mine.folded && !mine.allIn;
  $('actions').classList.toggle('hidden', !myTurn);
  $('preActions').classList.toggle('hidden', !canPre);

  // idle message
  let idle = '';
  if (!myTurn && !canPre) {
    if (!mine && me.watching) idle = `👀 You're watching from the gallery.${st.seats.some(s => !s) ? ` <button class="btn primary" onclick="socket.emit('watch', false)">🪑 Take a seat</button>` : ''}`;
    else if (!mine) idle = st.seats.some(s => !s) ? `👆 Pick an empty seat to join the game <button class="btn" onclick="socket.emit('watch', true)">👀 Just watch</button>` : 'Table is full. You are watching from the gallery';
    else if (h && h.done && mine.inHand && mine.cards.length && !mine.folded && !mine.won && h.results && !h.results.some(r => r.hand)) idle = '';
    else if (mine.sittingOut) idle = `You're sitting out. <button class="btn primary" onclick="socket.emit('sitOut', false)">I'm back</button>`;
    else if (mine.stack === 0 && !mine.inHand) idle = `You're out of chips. <button class="btn primary" onclick="$('rebuyBtn').click()">Add chips</button>`;
    else if (h && !mine.inHand) idle = "You'll be dealt in next hand";
    if (h && h.done && mine && mine.inHand && mine.cards.length && h.results && !h.results.some(r => r.hand))
      idle = `<button class="btn" onclick="socket.emit('show');this.disabled=true">🃏 Show my cards</button>`;
  }
  const idleEl = $('idle');
  if (idleEl.innerHTML !== idle) idleEl.innerHTML = idle;
  idleEl.classList.toggle('hidden', myTurn || canPre);

  if (myTurn && !wasMyTurn) {
    raiseTouched = false;
    wasMyTurn = true;
    if ($('preFold').checked) { $('preFold').checked = false; return send(legal.check ? 'check' : 'fold'); }
    if ($('preCall').checked) { $('preCall').checked = false; return send(legal.check ? 'check' : 'call'); }
    if ($('preCheck').checked) { $('preCheck').checked = false; if (legal.check) return send('check'); }
    sfx.turn();
    if (document.hidden) document.title = '⚡ Your turn! · Haste Casino';
  }
  if (!myTurn) { wasMyTurn = false; document.title = 'Haste Casino · Table'; return; }

  $('callBtn').innerHTML = legal.check ? '<span>Check</span><kbd>C</kbd>'
    : `<span>Call ${fmt(legal.call)}${legal.call >= mine.stack ? ' · all in' : ''}</span><kbd>C</kbd>`;
  const pot = h.pot, toCall = legal.call;
  $('odds').innerHTML = toCall > 0
    ? `Call <b>${fmt(toCall)}</b> to win <b>${fmt(pot + toCall)}</b> · you need <b>${Math.round(toCall / (pot + toCall) * 100)}%</b> equity`
    : (mine.bestHand ? `You have <b>${esc(mine.bestHand)}</b>` : '');

  const rr = legal.raise;
  $('raiseRow').classList.toggle('hidden', !rr);
  $('raiseBtn').classList.toggle('hidden', !rr);
  if (!rr) return;
  const slider = $('raiseSlider'), input = $('raiseInput');
  slider.min = input.min = rr.min; slider.max = input.max = rr.max; slider.step = 1;
  if (!raiseTouched) slider.value = input.value = rr.min;
  const presets = [['Min', rr.min]];
  for (const [lbl, f] of [['⅓', 1 / 3], ['½', .5], ['¾', .75], ['Pot', 1]]) {
    const to = Math.round(legal.currentBet + f * (pot + toCall));
    if (to > rr.min && to < rr.max) presets.push([lbl === 'Pot' ? 'Pot' : lbl + ' pot', to]);
  }
  presets.push(['All in', rr.max]);
  $('presets').innerHTML = presets.map(([l, v]) => `<button class="btn" data-v="${v}" onclick="setRaise(${v})">${l}</button>`).join('');
  updateRaise();
}
function setRaise(v) {
  const L = S.me.legal; if (!L || !L.raise) return;
  v = Math.max(L.raise.min, Math.min(L.raise.max, Math.round(Number(v) || 0)));
  raiseTouched = true; $('raiseSlider').value = $('raiseInput').value = v; updateRaise();
}
function updateRaise() {
  const L = S.me.legal; if (!L || !L.raise) return;
  const v = Number($('raiseInput').value), { min, max } = L.raise;
  $('raiseSlider').style.setProperty('--p', (max > min ? (v - min) / (max - min) * 100 : 100) + '%');
  $('raiseBtn').innerHTML = `<span>${v >= max ? '🔥 All in' : L.currentBet === 0 ? 'Bet' : 'Raise to'} ${fmt(v)}</span><kbd>R</kbd>`;
  document.querySelectorAll('#presets .btn').forEach(b => b.classList.toggle('on', Number(b.dataset.v) === v));
}
$('raiseSlider').oninput = e => setRaise(e.target.value);
$('raiseInput').oninput = e => { raiseTouched = true; $('raiseSlider').value = e.target.value; updateRaise(); };
$('raiseInput').onchange = e => setRaise(e.target.value);
$('minus').onclick = () => setRaise(Number($('raiseInput').value) - S.settings.bb);
$('plus').onclick = () => setRaise(Number($('raiseInput').value) + S.settings.bb);

function send(action, amount) { socket.emit('action', { action, amount }); }
$('foldBtn').onclick = () => {
  if (S.me.legal && S.me.legal.check && !confirm('You can check for free. Fold anyway?')) return;
  send('fold');
};
$('callBtn').onclick = () => send(S.me.legal.check ? 'check' : 'call');
$('raiseBtn').onclick = () => { sfx.chip(); send('raise', Number($('raiseInput').value)); };
['preFold', 'preCheck', 'preCall'].forEach(id => $(id).onchange = e => {
  if (e.target.checked) ['preFold', 'preCheck', 'preCall'].forEach(o => { if (o !== id) $(o).checked = false; });
});

document.addEventListener('keydown', e => {
  if (!S || !S.me || !S.me.legal || e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'f') $('foldBtn').click();
  if (k === 'c' || k === ' ') { e.preventDefault(); $('callBtn').click(); }
  if (k === 'r' && S.me.legal.raise) $('raiseBtn').click();
  if (k === 'arrowup') setRaise(Number($('raiseInput').value) + S.settings.bb);
  if (k === 'arrowdown') setRaise(Number($('raiseInput').value) - S.settings.bb);
});

// turn timer ring
(function tick() {
  if (S) {
    const h = S.hand;
    seatEls.forEach((el, i) => {
      const c = el.querySelector('circle');
      if (h && h.toAct === i && h.turnDeadline) {
        const left = h.turnDeadline - (Date.now() + clockOffset);
        const frac = Math.max(0, Math.min(1, left / (S.settings.turnTime * 1000)));
        c.style.strokeDashoffset = 100 - frac * 100;
        c.classList.toggle('low', left < 8000);
      } else c.style.strokeDashoffset = 100;
    });
  }
  requestAnimationFrame(tick);
})();

$('settingsBtn').onclick = () => {
  const st = S;
  const players = st.seats.filter(Boolean).map(p => `<tr><td>${esc(p.name)}</td>
    <td><input type="number" min="0" value="${p.stack}" id="adj${p.seat}" style="width:100px"></td>
    <td style="white-space:nowrap"><button class="btn" onclick="socket.emit('host:adjust',{seat:${p.seat},stack:$('adj${p.seat}').value})">Set</button>
    ${p.id !== st.me.id ? `<button class="btn danger" onclick="socket.emit('host:kick',${p.seat})">Remove</button>` : ''}</td></tr>`).join('');
  showModal(`<h3>⚙️ Host settings</h3>
    <div class="row3">
      <label>Small blind<input id="hsSb" type="number" value="${st.settings.sb}"></label>
      <label>Big blind<input id="hsBb" type="number" value="${st.settings.bb}"></label>
      <label>Turn timer (s)<input id="hsTt" type="number" value="${st.settings.turnTime}"></label>
    </div>
    ${dealerPickerHTML(st.settings.dealer)}
    <div class="row" style="justify-content:space-between">
      ${st.running && !st.paused ? `<button class="btn" onclick="socket.emit('host:pause');closeModal()">⏸ Pause after this hand</button>`
        : `<button class="btn" onclick="socket.emit('host:start');closeModal()">▶ Start / resume</button>`}
      <button class="btn primary" onclick="socket.emit('host:settings',{sb:$('hsSb').value,bb:$('hsBb').value,turnTime:$('hsTt').value,dealer:pickedDealer()});closeModal()">Save</button>
    </div>
    <h3 style="margin-top:22px">Players</h3>
    ${players ? `<table>${players}</table>` : '<p class="note">No one seated.</p>'}
    <p class="note">Stack changes apply between hands and are recorded in the ledger.</p>
    <div class="row"><button class="btn" onclick="closeModal()">Close</button></div>`);
  bindDealerPicker();
};

tallMQ.addEventListener('change', () => { if (S) { P = S; render(); } });

// ================= spectator gallery (corner seats) =================
const GALLERY_CHAIRS = 8;
function renderGallery() {
  const st = S, me = st.me || {}, el = $('gallery');
  const list = (st.watchers || []).slice().sort((a, b) => b.me - a.me);
  const chairs = Math.max(GALLERY_CHAIRS, list.length + (me.watching ? 0 : 1));
  const html = `<div class="g-head">👀 Gallery <b>${list.length}</b></div><div class="g-chairs">${
    Array.from({ length: chairs }, (_, k) => {
      const w = list[k];
      if (w) return `<span class="g-chair taken${w.me ? ' me' : ''}" title="${esc(w.name)}${w.me ? ' (you)' : ''}${w.watching ? '' : ' · looking for a seat'}"><span class="g-ava" style="--h:${hue(w.name)}">${esc(initials(w.name))}</span><small>${esc(w.name)}</small></span>`;
      const can = !me.watching;
      return `<button type="button" class="g-chair empty" ${can ? 'data-watch="1"' : 'disabled'} title="${can ? (me.seat >= 0 ? 'Leave the table and watch from here' : 'Just watch from the gallery') : 'Empty gallery seat'}"><span class="g-ava">🪑</span><small>${can ? 'Watch' : ''}</small></button>`;
    }).join('')}</div>${me.watching ? `<button type="button" class="btn g-play" data-play="1">🪑 Take a seat</button>` : ''}`;
  if (el.innerHTML !== html) el.innerHTML = html;
}
$('gallery').onclick = e => {
  if (e.target.closest('[data-play]')) { socket.emit('watch', false); return; }
  if (!e.target.closest('[data-watch]')) return;
  const mine = S.me && S.me.seat >= 0 ? S.seats[S.me.seat] : null;
  if (mine && mine.inHand && S.hand && !S.hand.done && !mine.folded && !confirm('Leave your seat and watch? Your hand will be folded.')) return;
  socket.emit('watch', true);
};

// First visit to a table without a seat: ask whether to play or just watch
function askPlayOrWatch() {
  const st = S, me = st.me || {}, key = 'hastePW:' + st.id;
  if (askPlayOrWatch.done || me.seat >= 0 || me.watching || sessionStorage[key]) { askPlayOrWatch.done = askPlayOrWatch.done || me.seat >= 0 || me.watching; return; }
  if (!$('modal').classList.contains('hidden')) return;
  askPlayOrWatch.done = true;
  const open = st.seats.filter(s => !s).length;
  showModal(`<h3>Welcome to the table</h3>
    <p class="note">${open ? `${open} seat${open === 1 ? '' : 's'} open.` : 'Every seat is taken right now.'} Do you want to play, or just watch?</p>
    <div class="pw-pick">
      <button type="button" class="pw" id="pwPlay" ${open ? '' : 'disabled'}><span>🃏</span><b>Play</b><small>Pick a seat and buy in</small></button>
      <button type="button" class="pw" id="pwWatch"><span>👀</span><b>Just watch</b><small>Sit in the gallery. You see the table but not anyone's cards</small></button>
    </div>`);
  const pick = watch => { sessionStorage[key] = watch ? 'watch' : 'play'; closeModal(); if (watch) socket.emit('watch', true); };
  $('pwPlay').onclick = () => pick(false);
  $('pwWatch').onclick = () => pick(true);
}

// ================= your picture on the table =================
// The picture is cropped to a square and shrunk here, so only a small image is sent.
function shrinkPhoto(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const n = 160, s = Math.min(img.naturalWidth, img.naturalHeight), cv = document.createElement('canvas');
      cv.width = cv.height = n;
      cv.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, n, n);
      URL.revokeObjectURL(url);
      res(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    img.src = url;
  });
}
let photoSent = false;
function sendSavedPhoto() { try { if (localStorage.hastePhoto) socket.emit('photo', localStorage.hastePhoto); } catch {} }
socket.on('connect', () => { photoSent = false; });
$('photoBtn').onclick = () => {
  const cur = localStorage.hastePhoto || '';
  const name = (S && S.me && S.me.name) || localStorage.feltName || '?';
  showModal(`<h3>Your picture</h3>
    <p class="note">Shows in your seat at the table instead of your initials. It stays on this device for your next games.</p>
    <div class="photo-pick">
      <div class="photo-prev" id="photoPrev" style="--h:${hue(name)}">${cur ? '' : esc(initials(name))}</div>
      <div class="photo-btns">
        <label class="btn primary">📁 Choose a picture<input type="file" id="photoFile" accept="image/*" hidden></label>
        <button type="button" class="btn ${cur ? '' : 'hidden'}" id="photoRemove">Remove</button>
      </div>
    </div>
    <p class="note" id="photoMsg"></p>
    <div class="row"><button type="button" class="btn" onclick="closeModal()">Done</button></div>`);
  const prev = $('photoPrev');
  if (cur) prev.style.backgroundImage = `url("${cur}")`;
  $('photoFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    $('photoMsg').textContent = 'Getting it ready…';
    try {
      const data = await shrinkPhoto(f);
      try { localStorage.hastePhoto = data; } catch {}
      prev.style.backgroundImage = `url("${data}")`; prev.textContent = '';
      $('photoRemove').classList.remove('hidden');
      socket.emit('photo', data);
      $('photoMsg').textContent = '✅ Done! Everyone at the table can see it.';
    } catch { $('photoMsg').textContent = 'That file could not be opened. Try a JPG or PNG picture.'; }
  };
  $('photoRemove').onclick = () => {
    delete localStorage.hastePhoto; socket.emit('photo', null);
    prev.style.backgroundImage = ''; prev.textContent = initials(name);
    $('photoRemove').classList.add('hidden'); $('photoMsg').textContent = 'Picture removed.';
  };
};
