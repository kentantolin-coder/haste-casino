/* ================= Haste Casino · house games client (Lucky 9, Blackjack, Baccarat) =================
 * Same approach as the poker table: DOM persists, and differences between states drive animations.
 */
const SEAT_POS_WIDE = [[7, 40], [18, 67], [33, 85], [50, 92], [67, 85], [82, 67], [93, 40]];
const SEAT_POS_TALL = [[13, 46], [13, 68], [30, 86], [50, 93], [70, 86], [87, 68], [87, 46]];
const tallMQ = matchMedia('(max-width: 860px)');
const SPOS = () => (tallMQ.matches ? SEAT_POS_TALL : SEAT_POS_WIDE);
const NSEATS = 7;

const seatsEl = $('seats');
const seatEls = [];
for (let i = 0; i < NSEATS; i++) {
  const el = document.createElement('div');
  el.className = 'cseat vacant';
  el.innerHTML = `
    <div class="hands"></div>
    <div class="cbet gone"><span class="chipstack"><i></i><i></i></span><span class="amt"></span></div>
    <div class="pod hidden">
      <div class="avatar"><svg viewBox="0 0 50 50"><circle cx="25" cy="25" r="24" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg><span class="ini"></span></div>
      <div class="info"><div class="nm"></div><div class="st"></div></div><span class="medal-slot"></span>
    </div>
    <div class="act-tag hidden"></div>
    <button class="btn sit">＋ Sit</button>`;
  el.querySelector('.sit').onclick = () => openSit(i);
  seatsEl.appendChild(el);
  seatEls.push(el);
}
const q = (i, sel) => seatEls[i].querySelector(sel);
const seatBox = i => seatEls[i], seatAnchor = i => q(i, '.pod');
Dealer.mount($('dealerSpot'));
const shoePt = () => pointOf($('shoe'));
const trayPt = () => pointOf($('tray'));

const FELT_PRINT = {
  lucky9: ['LUCKY 9', 'Natural 9 pays 2 to 1 · Banker draws on 5 or less'],
  blackjack: ['BLACKJACK PAYS 3 TO 2', 'Dealer stands on all 17s · Double on any two · One split'],
  baccarat: ['BACCARAT', 'Banker pays 0.95 to 1 · Tie pays 8 to 1']
};

// ---------- card syncing ----------
// Make `box` show `cards`; `key` changes per round so old cards are swept away first.
function syncCards(box, key, cards, delayFor) {
  if (box.dataset.key !== key) {
    [...box.children].forEach(c => {
      if (c._leaving) return;
      c._leaving = true;
      flyOut(c, shoePt(), { dur: 380 }).onfinish = () => c.remove();
    });
    box.dataset.key = key;
  }
  const live = [...box.children].filter(c => !c._leaving);
  cards.forEach((code, i) => {
    let c = live[i];
    if (!c) {
      c = makeCard(code);
      box.appendChild(c);
      const d = delayFor ? delayFor(i) : 60;
      if (d === null) { if (code !== 'back') c.classList.remove('down'); return; }
      flyIn(c, shoePt(), { delay: d, dur: 420, rotate: -120 });
      setTimeout(sfx.card, d);
      if (code !== 'back') flipUp(c, d + 380);
    } else if (code !== 'back' && c.dataset.code !== code) {
      setFace(c, code); flipUp(c, 80);
    }
  });
  live.slice(cards.length).forEach(c => c.remove());
}

function handValueLabel(type, h) {
  if (!h || h.value == null) return '';
  if (type === 'blackjack') {
    if (h.status === 'bust') return `BUST ${h.value}`;
    if (h.status === 'blackjack') return 'BLACKJACK';
    return h.soft ? `${h.value - 10} / ${h.value}` : String(h.value);
  }
  return h.natural ? 'NATURAL 9' : String(h.value);
}
const fmtBet = b => (b == null ? 0 : typeof b === 'number' ? fmt(b)
  : ['player', 'banker', 'tie'].filter(k => b[k]).map(k => `${k[0].toUpperCase()} ${fmt(b[k])}`).join(' · '));

// ================= main render =================
function render() {
  const st = S, prev = P, first = !prev;
  const me = st.me || {};
  const type = st.type;
  const inRound = st.phase !== 'betting';
  const roundKey = inRound ? 'r' + st.roundNumber : '';
  const newRound = inRound && !first && (!prev || prev.roundNumber !== st.roundNumber || prev.phase === 'betting');
  const justSettled = st.phase === 'settled' && prev && prev.phase !== 'settled' && !first;
  const pos = SPOS();

  document.body.dataset.game = type;
  document.title = `${st.gameName} · Haste Casino`;
  $('stakes').textContent = `${st.gameName} · ${fmt(st.settings.minBet)}–${fmt(st.settings.maxBet)}`;
  $('handNo').textContent = st.roundNumber ? `Round #${st.roundNumber}` : '';
  const [t1, t2] = FELT_PRINT[type];
  const fp = `<b>${t1}</b><span>${t2}</span>`;
  if ($('feltPrint').innerHTML !== fp) $('feltPrint').innerHTML = fp;
  Dealer.update(st);
  renderRankPill(st);
  showRankChanges(st);

  // initial-deal order for staggered animation
  const order = st.seats.map((p, i) => (p && p.inRound ? i : -1)).filter(i => i >= 0);
  const nDeal = order.length + 1;
  const dealDelay = (k, i) => (newRound ? 250 + (i * nDeal + k) * 150 : 60);

  st.seats.forEach((p, i) => {
    const el = seatEls[i];
    const [x, y] = pos[i];
    el.style.left = x + '%'; el.style.top = y + '%';
    const pod = q(i, '.pod'), tag = q(i, '.act-tag'), sit = q(i, '.sit'), hands = q(i, '.hands'), cbet = q(i, '.cbet');
    if (!p) {
      el.className = 'cseat vacant';
      pod.classList.add('hidden'); tag.classList.add('hidden');
      sit.classList.toggle('hidden', me.seat >= 0);
      [...hands.querySelectorAll('.cards')].forEach(b => syncCards(b, '', []));
      cbet.classList.add('gone'); cbet._amt = 0; el._id = null;
      return;
    }
    sit.classList.add('hidden'); pod.classList.remove('hidden'); tag.classList.remove('hidden');
    const res = p.result;
    el.className = ['cseat', p.id === me.id ? 'me' : '', st.toAct === i && st.phase === 'playing' ? 'turn' : '',
      p.sittingOut ? 'out' : '', res && res.delta > 0 ? 'winner' : '', p.connected ? '' : 'offline'].join(' ');

    if (el._id !== p.id || el._name !== p.name) {
      el._id = p.id; el._name = p.name;
      q(i, '.nm').textContent = p.name;
      q(i, '.ini').textContent = initials(p.name);
      q(i, '.avatar').style.setProperty('--h', hue(p.name));
      q(i, '.st')._v = undefined;
    }
    if (p.rank && el._mmr !== p.rank.mmr) {
      el._mmr = p.rank.mmr;
      q(i, '.medal-slot').innerHTML = medalSVG(p.rank, 18);
      q(i, '.avatar').style.setProperty('--tc', p.rank.color);
    }
    let ht = pod.querySelector('.host-tag');
    if (p.isHost && !ht) { ht = document.createElement('span'); ht.className = 'host-tag'; ht.textContent = 'HOST'; pod.appendChild(ht); }
    if (!p.isHost && ht) ht.remove();

    tween(q(i, '.st'), p.stack, { delay: justSettled && res && res.payout > 0 ? 1300 : 0, dur: 600 });

    // tag
    let text = '', cls = '';
    if (res) { text = `${res.delta > 0 ? '+' : ''}${fmt(res.delta)} · ${res.label}`; cls = res.delta > 0 ? 't-win' : res.delta < 0 ? 't-fold' : 't-check'; }
    else if (st.phase === 'betting' && p.ready) { text = 'Ready ✓'; cls = 't-call'; }
    else if (st.phase === 'betting' && p.staked) { text = 'Betting'; cls = 't-bet'; }
    else if (st.toAct === i && st.phase === 'playing') { text = 'Thinking…'; cls = 't-raise'; }
    else if (!p.connected) text = 'Offline';
    else if (p.sittingOut) text = 'Sitting out';
    if (tag.textContent !== text) {
      tag.textContent = text; tag.className = 'act-tag ' + cls;
      if (text && !first) { tag.classList.remove('pop'); void tag.offsetWidth; tag.classList.add('pop'); }
    } else tag.className = 'act-tag ' + cls;

    // hands (blackjack can have two after a split)
    const k = order.indexOf(i);
    const want = Math.max(1, p.hands.length);
    while (hands.children.length < want) {
      const h = document.createElement('div'); h.className = 'hand';
      h.innerHTML = '<div class="cards"></div><div class="hval hidden"></div>';
      hands.appendChild(h);
    }
    [...hands.children].forEach((hEl, hi) => {
      const h = p.hands[hi];
      const box = hEl.querySelector('.cards');
      syncCards(box, h ? roundKey + ':' + hi : '', h ? h.cards : [], ci => (hi === 0 ? dealDelay(k, ci) : 60));
      const hv = hEl.querySelector('.hval');
      const label = handValueLabel(type, h);
      hv.classList.toggle('hidden', !label);
      if (hv.textContent !== label) { hv.textContent = label; hv.classList.remove('pop'); void hv.offsetWidth; hv.classList.add('pop'); }
      hv.className = 'hval' + (label ? '' : ' hidden') + (h && h.status === 'bust' ? ' bust' : '') +
        (h && (h.status === 'blackjack' || h.natural) ? ' natural' : '') + (h && h.doubled ? ' doubled' : '');
      hEl.classList.toggle('active', !!(h && p.hands.length > 1 && st.toAct === i && p.active === hi && st.phase === 'playing'));
      if (hi >= want && !h) setTimeout(() => { if (!hEl.querySelector('.cards').children.length && hands.children.length > 1) hEl.remove(); }, 450);
    });

    // bet chips
    const amt = p.staked || 0;
    const prevAmt = cbet._amt || 0;
    if (justSettled && res && cbet._settled !== st.roundNumber) {
      cbet._settled = st.roundNumber;
      const betPt = pointOf(cbet), podPt = pointOf(pod);
      if (res.payout > res.staked * 0 && res.delta > 0) {
        flyChips(trayPt(), betPt, { n: 4, delay: 300, dur: 500 });
        setTimeout(() => { flyChips(pointOf(cbet), podPt, { n: 5, dur: 500 }); cbet.classList.add('gone'); }, 1000);
      } else if (res.payout > 0) {
        setTimeout(() => { flyChips(betPt, podPt, { n: 3, dur: 450 }); cbet.classList.add('gone'); }, 600);
      } else {
        setTimeout(() => { flyChips(betPt, trayPt(), { n: 3, dur: 500 }); cbet.classList.add('gone'); }, 450);
      }
      if (p.id === me.id) setTimeout(() => (res.delta > 0 ? sfx.win() : res.delta < 0 ? sfx.fold() : sfx.check()), 900);
      cbet._amt = 0;
    } else if (st.phase === 'settled' && cbet._settled === st.roundNumber) {
      // keep hidden while results show
    } else {
      if (amt > prevAmt && !first) flyChips(pointOf(pod), pointOf(cbet), { n: Math.min(4, 1 + Math.floor((amt - prevAmt) / st.settings.minBet / 5)), dur: 360 });
      cbet._amt = amt;
      if (amt > 0) {
        cbet.classList.remove('gone');
        cbet.querySelector('.amt').textContent = fmtBet(p.bet) || fmt(amt);
        cbet.querySelector('.chipstack').innerHTML = '<i></i>'.repeat(Math.min(4, 1 + Math.floor(Math.log10(Math.max(1, amt / st.settings.minBet)) * 2)));
      } else cbet.classList.add('gone');
    }
  });

  // ---- dealer / baccarat hands ----
  const isBacc = type === 'baccarat';
  $('dealerHand').classList.toggle('hidden', isBacc);
  $('baccPlayer').classList.toggle('hidden', !isBacc);
  $('baccBanker').classList.toggle('hidden', !isBacc);
  $('road').classList.toggle('hidden', !isBacc);
  if (!isBacc) {
    const d = st.dealer;
    syncCards($('dealerHand').querySelector('.cards'), roundKey, d ? d.cards : [], i => dealDelay(order.length, i));
    const hv = $('dealerHand').querySelector('.hval');
    let label = '';
    if (d && d.value != null) label = d.blackjack ? 'BLACKJACK' : d.bust ? `BUST ${d.value}` : d.natural ? 'NATURAL 9' : String(d.value);
    hv.classList.toggle('hidden', !label);
    if (hv.textContent !== label) { hv.textContent = label; hv.classList.remove('pop'); void hv.offsetWidth; hv.classList.add('pop'); }
    hv.classList.toggle('bust', !!(d && d.bust));
  } else {
    const x = st.extra;
    const pd = [200, 500], bd = [350, 650];
    syncCards($('baccPlayer').querySelector('.cards'), roundKey, x ? x.player.cards : [], i => (newRound && i < 2 ? pd[i] : 60));
    syncCards($('baccBanker').querySelector('.cards'), roundKey, x ? x.banker.cards : [], i => (newRound && i < 2 ? bd[i] : 60));
    for (const [id, side] of [['baccPlayer', 'player'], ['baccBanker', 'banker']]) {
      const hv = $(id).querySelector('.hval');
      const label = x ? String(x[side].value) : '';
      hv.classList.toggle('hidden', !label);
      if (hv.textContent !== label) hv.textContent = label;
      $(id).classList.toggle('win', !!(x && (x.outcome === side || x.outcome === 'tie')));
    }
    const road = st.history.map(r => `<i class="bead b-${r}">${r}</i>`).join('');
    if ($('road').innerHTML !== road) $('road').innerHTML = road || '<span class="note">Results appear here</span>';
  }

  renderBanner();
  renderTopButtons();
  renderDock();
  renderMsgs();
  if (st.me && st.me.legal && !(prev && prev.me && prev.me.legal)) sfx.turn();
}

function renderBanner() {
  const st = S, banner = $('banner');
  const seated = st.seats.filter(Boolean).length;
  let html = '';
  if (st.paused) {
    html = st.isHost ? `<span>⏸ Paused</span><button class="btn primary" onclick="socket.emit('host:start')">Resume</button>` : '<span>⏸ The host paused the game</span>';
  } else if (st.phase === 'betting') {
    if (!seated) html = '<span>Take a seat to start playing</span>';
    else if (st.betDeadline) html = `<span>⏳ Bets close in <b id="countdown"></b></span>`;
    else html = `<span>${st.type === 'baccarat' ? 'Player, Banker or Tie? ' : ''}Place your bets to start the round</span>`;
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

// ================= dock =================
let spot = 'player';
function chipValues() {
  const { minBet, maxBet } = S.settings;
  return [1, 5, 10, 25, 100].map(m => m * minBet).filter(v => v <= maxBet);
}
const CHIP_TONES = ['#d8d2c4', '#c0392b', '#2f7fd0', '#2e9e5b', '#8e44ad'];
function myBet() { const m = S.me; return m && m.seat >= 0 && S.seats[m.seat] ? S.seats[m.seat].bet : null; }

function renderDock() {
  const st = S, me = st.me || {};
  const mine = me.seat >= 0 ? st.seats[me.seat] : null;
  const legal = me.legal;
  const canBet = st.phase === 'betting' && mine && !mine.sittingOut && mine.stack >= st.settings.minBet && !st.paused;
  $('betDock').classList.toggle('hidden', !canBet);
  $('actDock').classList.toggle('hidden', !legal);

  if (canBet) {
    const isBacc = st.type === 'baccarat';
    $('spots').classList.toggle('hidden', !isBacc);
    const b = myBet();
    if (isBacc) {
      document.querySelectorAll('.spot').forEach(s => {
        s.classList.toggle('on', s.dataset.spot === spot);
        s.querySelector('b').textContent = fmt((b && b[s.dataset.spot]) || 0);
      });
    }
    const total = mine.staked || 0;
    $('betTotal').innerHTML = total ? `Your bet <b>${fmtBet(b)}</b>${mine.ready ? ' · <span class="ok">Ready ✓</span>' : ''}` : `Pick chips to bet (${fmt(st.settings.minBet)}–${fmt(st.settings.maxBet)})`;
    const chips = chipValues();
    const chipHTML = chips.map((v, k) => `<button class="chip-btn" style="--c:${CHIP_TONES[k]}" data-v="${v}" ${v > mine.stack - (isBacc ? total : 0) && v > mine.stack ? 'disabled' : ''}><span>${v >= 1000 ? (v / 1000) + 'K' : v}</span></button>`).join('');
    if ($('chipRow').dataset.sig !== chips.join()) { $('chipRow').innerHTML = chipHTML; $('chipRow').dataset.sig = chips.join(); }
    $('rebetBtn').disabled = !st.lastBets;
    $('readyBtn').disabled = !total || mine.ready;
    $('readyBtn').innerHTML = mine.ready ? '<span>Ready ✓</span>' : '<span>⚡ Deal</span><kbd>Space</kbd>';
  }

  if (legal) {
    const labels = st.type === 'lucky9'
      ? { draw: ['🃏 Draw', 'D', 'call'], stand: ['✋ Stay', 'S', 'fold'] }
      : { hit: ['🃏 Hit', 'H', 'call'], stand: ['✋ Stand', 'S', 'fold'], double: ['2× Double', 'D', 'raise'], split: ['✂ Split', 'P', 'raise'] };
    const sig = legal.join();
    if ($('actBtns').dataset.sig !== sig + st.type) {
      $('actBtns').dataset.sig = sig + st.type;
      $('actBtns').innerHTML = legal.map(a => `<button class="btn act ${labels[a][2]}" data-a="${a}"><span>${labels[a][0]}</span><kbd>${labels[a][1]}</kbd></button>`).join('');
    }
    const h = mine.hands[mine.active] || mine.hands[0];
    const dv = st.dealer && st.dealer.value != null ? ` · Dealer shows <b>${st.dealer.value}</b>` : '';
    $('actInfo').innerHTML = h ? `Your hand <b>${handValueLabel(st.type, h)}</b>${dv}` : '';
  }

  let idle = '';
  if (!canBet && !legal) {
    if (!mine) idle = st.seats.some(s => !s) ? '👆 Pick an empty seat to play' : 'Table is full. You are watching';
    else if (mine.sittingOut) idle = `You're sitting out. <button class="btn primary" onclick="socket.emit('sitOut', false)">I'm back</button>`;
    else if (st.phase === 'betting' && mine.stack < st.settings.minBet) idle = `Not enough chips for the minimum bet. <button class="btn primary" onclick="$('rebuyBtn').click()">Add chips</button>`;
    else if (st.phase === 'playing') {
      const who = st.seats[st.toAct];
      idle = !mine.inRound ? 'You’ll play next round' : who ? `⏳ ${esc(who.name)} is deciding…` : '';
    } else if (st.phase === 'dealer') idle = st.type === 'baccarat' ? '🃏 Drawing cards…' : `🃏 ${esc(st.dealerName)} is playing the house hand…`;
    else if (st.phase === 'settled' && mine.result) idle = `${mine.result.delta > 0 ? '🏆' : mine.result.delta < 0 ? '💀' : '🤝'} ${esc(mine.result.label)} · <b>${mine.result.delta > 0 ? '+' : ''}${fmt(mine.result.delta)}</b>`;
    else if (st.paused) idle = 'Paused';
  }
  if ($('idle').innerHTML !== idle) $('idle').innerHTML = idle;
  $('idle').classList.toggle('hidden', !idle);
}

function placeChip(v) {
  const st = S, me = st.me, mine = st.seats[me.seat];
  const b = myBet();
  if (st.type === 'baccarat') {
    const nb = { player: 0, banker: 0, tie: 0, ...(b || {}) };
    nb[spot] = Math.min(st.settings.maxBet, nb[spot] + v);
    socket.emit('bet', nb);
  } else {
    socket.emit('bet', Math.min(st.settings.maxBet, mine.stack, (b || 0) + v));
  }
  sfx.chip();
}
$('chipRow').onclick = e => { const b = e.target.closest('.chip-btn'); if (b && !b.disabled) placeChip(Number(b.dataset.v)); };
$('spots').onclick = e => { const s = e.target.closest('.spot'); if (s) { spot = s.dataset.spot; renderDock(); } };
$('clearBet').onclick = () => socket.emit('bet', S.type === 'baccarat' ? {} : 0);
$('rebetBtn').onclick = () => { if (S.lastBets) { socket.emit('bet', S.lastBets); sfx.chips(); } };
$('readyBtn').onclick = () => socket.emit('ready');
$('actBtns').onclick = e => { const b = e.target.closest('[data-a]'); if (b) socket.emit('action', { action: b.dataset.a }); };

document.addEventListener('keydown', e => {
  if (!S || e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === ' ' && !$('betDock').classList.contains('hidden')) { e.preventDefault(); $('readyBtn').click(); }
  const legal = S.me && S.me.legal;
  if (!legal) return;
  const map = S.type === 'lucky9' ? { d: 'draw', s: 'stand' } : { h: 'hit', s: 'stand', d: 'double', p: 'split' };
  if (map[k] && legal.includes(map[k])) socket.emit('action', { action: map[k] });
});

// countdowns & turn rings
(function tick() {
  if (S) {
    const now = Date.now() + clockOffset;
    const cd = $('countdown');
    if (cd && S.betDeadline) cd.textContent = Math.max(0, Math.ceil((S.betDeadline - now) / 1000)) + 's';
    seatEls.forEach((el, i) => {
      const c = el.querySelector('circle');
      if (S.phase === 'playing' && S.toAct === i && S.turnDeadline) {
        const left = S.turnDeadline - now;
        c.style.strokeDashoffset = 100 - Math.max(0, Math.min(1, left / (S.settings.turnTime * 1000))) * 100;
        c.classList.toggle('low', left < 6000);
      } else c.style.strokeDashoffset = 100;
    });
  }
  requestAnimationFrame(tick);
})();

// host settings
$('settingsBtn').onclick = () => {
  const st = S;
  const players = st.seats.filter(Boolean).map(p => `<tr><td>${esc(p.name)}</td>
    <td><input type="number" min="0" value="${p.stack}" id="adj${p.seat}" style="width:100px"></td>
    <td style="white-space:nowrap"><button class="btn" onclick="socket.emit('host:adjust',{seat:${p.seat},stack:$('adj${p.seat}').value})">Set</button>
    ${p.id !== st.me.id ? `<button class="btn danger" onclick="socket.emit('host:kick',${p.seat})">Remove</button>` : ''}</td></tr>`).join('');
  showModal(`<h3>⚙️ Host settings</h3>
    <div class="row3">
      <label>Min bet<input id="hsMin" type="number" value="${st.settings.minBet}"></label>
      <label>Max bet<input id="hsMax" type="number" value="${st.settings.maxBet}"></label>
      <label>Turn timer (s)<input id="hsTt" type="number" value="${st.settings.turnTime}"></label>
    </div>
    ${dealerPickerHTML(st.settings.dealer)}
    <div class="row" style="justify-content:space-between">
      ${!st.paused ? `<button class="btn" onclick="socket.emit('host:pause');closeModal()">⏸ Pause after this round</button>`
        : `<button class="btn" onclick="socket.emit('host:start');closeModal()">▶ Resume</button>`}
      <button class="btn primary" onclick="socket.emit('host:settings',{minBet:$('hsMin').value,maxBet:$('hsMax').value,turnTime:$('hsTt').value,dealer:pickedDealer()});closeModal()">Save</button>
    </div>
    <h3 style="margin-top:22px">Players</h3>
    ${players ? `<table>${players}</table>` : '<p class="note">No one seated.</p>'}
    <div class="row"><button class="btn" onclick="closeModal()">Close</button></div>`);
  bindDealerPicker();
};

tallMQ.addEventListener('change', () => { if (S) { P = S; render(); } });
