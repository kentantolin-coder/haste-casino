/* ================= Haste Casino · table client =================
 * Renders incrementally: DOM nodes for seats, cards and bets persist between
 * updates, and differences between the previous and current state drive the
 * animations (deal, flip, muck, chips to pot, pot to winner).
 */
const $ = id => document.getElementById(id);
const gameId = decodeURIComponent(location.pathname.split('/').pop());
const pid = localStorage.feltId || (localStorage.feltId = crypto.randomUUID());
const socket = io();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n).toLocaleString();
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const wait = ms => new Promise(r => setTimeout(r, ms));

let S = null, P = null;     // current & previous state
let clockOffset = 0;
const prefs = {
  get sound() { return localStorage.hasteSound !== '0'; },
  get four() { return localStorage.feltFour === '1'; },
  get felt() { return localStorage.hasteFelt || 'emerald'; }
};
document.body.dataset.felt = prefs.felt;

// Seat positions (% of the table box). Index 0 = bottom centre (you), then clockwise.
const POS_WIDE = [[50, 101], [17, 93], [1, 58], [8, 13], [33, -4], [67, -4], [92, 13], [99, 58], [83, 93]];
const POS_TALL = [[50, 101], [19, 88], [14, 60], [15, 27], [33, 3], [67, 3], [85, 27], [86, 60], [81, 88]];
const tallMQ = matchMedia('(max-width: 860px)');
const POS = () => tallMQ.matches ? POS_TALL : POS_WIDE;
const CENTER = [50, 50];

// ================= sound (synthesised, no files) =================
let AC = null;
function audio() {
  if (!prefs.sound) return null;
  if (!AC) try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  if (AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(freq, dur, type = 'sine', vol = .06, when = 0) {
  const ac = audio(); if (!ac) return;
  const t = ac.currentTime + when, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + .02);
}
function noise(dur, vol, freq, when = 0) {
  const ac = audio(); if (!ac) return;
  const t = ac.currentTime + when, len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = .8; g.gain.value = vol;
  src.buffer = buf; src.connect(f).connect(g).connect(ac.destination); src.start(t);
}
const sfx = {
  card: () => noise(.07, .5, 2600),
  flip: () => noise(.05, .35, 4200),
  chip: () => { tone(2600, .045, 'triangle', .05); tone(3400, .05, 'triangle', .04, .035); },
  chips: () => { for (let i = 0; i < 4; i++) tone(2400 + Math.random() * 1400, .04, 'triangle', .035, i * .045); },
  check: () => { tone(170, .07, 'sine', .25); tone(150, .07, 'sine', .2, .09); },
  fold: () => noise(.22, .35, 900),
  turn: () => { tone(740, .12, 'sine', .07); tone(1110, .2, 'sine', .07, .11); },
  allin: () => { tone(220, .35, 'sawtooth', .03); tone(330, .35, 'sawtooth', .03, .05); noise(.3, .2, 300); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, .2, 'triangle', .06, i * .08)),
  pop: () => tone(900, .06, 'sine', .05)
};
document.addEventListener('pointerdown', () => audio(), { once: true });

// ================= DOM scaffolding =================
const tableEl = $('table'), fxEl = $('fx'), seatsEl = $('seats');
const seatEls = [], betEls = [];
for (let i = 0; i < 9; i++) {
  const el = document.createElement('div');
  el.className = 'seat vacant';
  el.innerHTML = `
    <div class="hole"></div>
    <div class="pod hidden">
      <div class="avatar"><svg viewBox="0 0 50 50"><circle cx="25" cy="25" r="24" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg><span class="ini"></span></div>
      <div class="info"><div class="nm"></div><div class="st"></div></div>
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

function pointOf(el) {
  const r = el.getBoundingClientRect(), t = tableEl.getBoundingClientRect();
  return { x: r.left + r.width / 2 - t.left, y: r.top + r.height / 2 - t.top };
}

// ================= cards =================
const SYM = { c: '♣', d: '♦', h: '♥', s: '♠' };
function makeCard(code) {
  const el = document.createElement('div');
  el.className = 'card down';
  el.innerHTML = '<div class="inner"><div class="face front"></div><div class="face back"></div></div>';
  if (code && code !== 'back') setFace(el, code);
  return el;
}
function setFace(el, code) {
  el.dataset.code = code;
  if (code === 'back') return;
  const r = code[0] === 'T' ? '10' : code[0], s = code[1], sym = SYM[s];
  const court = 'JQK'.includes(r);
  const f = el.querySelector('.front');
  f.className = `face front suit-${s}${prefs.four ? ' four' : ''}`;
  f.innerHTML = `<div class="idx tl">${r}<i>${sym}</i></div>
    <div class="pip${court ? ' court' : ''}">${court ? `<span>${r}</span><i>${sym}</i>` : (r === 'A' ? `<span style="font-size:1.25em">${sym}</span>` : sym)}</div>
    <div class="idx br">${r}<i>${sym}</i></div>`;
}
function flipUp(el, delay = 0) {
  setTimeout(() => { el.classList.remove('down'); sfx.flip(); }, delay);
}
// Animate an element in from a table point (e.g. the deck).
function flyIn(el, from, { delay = 0, dur = 480, rotate = -160 } = {}) {
  const to = pointOf(el);
  const dx = from.x - to.x, dy = from.y - to.y;
  return el.animate([
    { transform: `translate(${dx}px, ${dy}px) rotate(${rotate}deg) scale(.5)`, opacity: 0 },
    { opacity: 1, offset: .15 },
    { transform: 'none', opacity: 1 }
  ], { duration: dur, delay, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
}
function flyOut(el, to, { delay = 0, dur = 420 } = {}) {
  const from = pointOf(el);
  return el.animate([
    { transform: 'none', opacity: 1 },
    { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) rotate(120deg) scale(.4)`, opacity: 0 }
  ], { duration: dur, delay, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' });
}

// ================= chips =================
const CHIP_COLORS = ['#ff3d81', '#4d8dff', '#ffb703', '#35d07f', '#2de2e6', '#b05cff'];
function flyChips(from, to, { n = 3, delay = 0, dur = 520, sound = true } = {}) {
  for (let k = 0; k < n; k++) {
    const c = document.createElement('div');
    c.className = 'fly-chip';
    c.style.cssText = `left:${from.x}px;top:${from.y}px;--c:${CHIP_COLORS[(Math.random() * CHIP_COLORS.length) | 0]}`;
    fxEl.appendChild(c);
    const jitter = () => (Math.random() - .5) * 14;
    const mid = { x: (from.x + to.x) / 2 + jitter(), y: Math.min(from.y, to.y) - 20 };
    const a = c.animate([
      { transform: 'translate(0,0) scale(.7)', opacity: 0 },
      { transform: `translate(${mid.x - from.x}px, ${mid.y - from.y}px) scale(1.05)`, opacity: 1, offset: .45 },
      { transform: `translate(${to.x - from.x + jitter()}px, ${to.y - from.y + jitter()}px) scale(.9)`, opacity: 1 }
    ], { duration: dur, delay: delay + k * 55, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'backwards' });
    a.onfinish = () => c.remove();
  }
  if (sound) setTimeout(sfx.chips, delay + dur - 60);
}

// ================= number tweening =================
function tween(el, to, { dur = 600, delay = 0, prefix = '' } = {}) {
  const from = el._v ?? to;
  el._v = to;
  cancelAnimationFrame(el._raf); clearTimeout(el._tw);
  if (from === to) { el.textContent = prefix + fmt(to); return; }
  el._tw = setTimeout(() => {
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - (1 - k) ** 3;
      el.textContent = prefix + fmt(Math.round(from + (to - from) * e));
      if (k < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  }, delay);
}

// ================= connection =================
function join() { socket.emit('join', { gameId, playerId: pid, name: localStorage.feltName }); }
socket.on('connect', () => { if (localStorage.feltName) join(); else askName(join); });
socket.on('notfound', () => showModal(`<h3>Table not found</h3><p class="note">This table doesn't exist anymore. The server may have restarted.</p>
  <div class="row"><a class="btn primary" href="/">Create a new table</a></div>`));
socket.on('toast', msg => toast(msg));
socket.on('state', st => { clockOffset = st.serverTime - Date.now(); P = S; S = st; render(); });
socket.on('react', ({ playerId, emoji }) => floatEmoji(playerId, emoji));
socket.on('bubble', ({ playerId, msg }) => {
  const i = seatOf(playerId); if (i < 0) return;
  seatEls[i].querySelectorAll('.bubble').forEach(b => b.remove());
  const b = document.createElement('div'); b.className = 'bubble'; b.textContent = msg;
  seatEls[i].appendChild(b); setTimeout(() => b.remove(), 4000);
});
const seatOf = id => S ? S.seats.findIndex(p => p && p.id === id) : -1;

// ================= main render =================
const hue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const initials = n => n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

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
      sit.classList.toggle('hidden', me.seat >= 0);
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
    if (!mine) idle = st.seats.some(s => !s) ? '👆 Pick an empty seat to join the game' : 'Table is full. You are spectating';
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

// ================= chat, log, reactions =================
let lastChat = 0, lastLog = 0;
function renderMsgs() {
  const fill = (el, items, fn, key) => {
    const last = items.length ? items[items.length - 1].t + ':' + items.length : 0;
    if (last === key) return key;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    el.innerHTML = items.map(fn).join('');
    if (atBottom) el.scrollTop = el.scrollHeight;
    return last;
  };
  lastChat = fill($('chat'), S.chat, m => `<div><b>${esc(m.name)}</b> ${esc(m.msg)}</div>`, lastChat);
  lastLog = fill($('log'), S.log, m => {
    const cls = m.msg.startsWith('--') ? 'hd' : / wins? /.test(m.msg) ? 'wn' : '';
    return `<div class="sys ${cls}">${esc(m.msg.replace(/^-- | --$/g, ''))}</div>`;
  }, lastLog);
}
$('chatForm').onsubmit = e => { e.preventDefault(); const v = $('chatInput').value.trim(); if (v) socket.emit('chat', v); $('chatInput').value = ''; };
document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
  $('chatPanel').classList.toggle('hidden', b.dataset.tab !== 'chat');
  $('logPanel').classList.toggle('hidden', b.dataset.tab !== 'log');
  const el = b.dataset.tab === 'chat' ? $('chat') : $('log'); el.scrollTop = el.scrollHeight;
});
$('reacts').innerHTML = ['😂', '😮', '🔥', '👏', '😭', '🤡', '💀', '🎉', '😤', '🙏'].map(e => `<button title="React">${e}</button>`).join('');
$('reacts').onclick = e => { if (e.target.tagName === 'BUTTON') socket.emit('react', e.target.textContent); };
function floatEmoji(playerId, emoji) {
  const i = seatOf(playerId);
  const pt = i >= 0 ? pointOf(q(i, '.pod')) : { x: tableEl.clientWidth / 2, y: tableEl.clientHeight };
  for (let k = 0; k < 3; k++) {
    const e = document.createElement('div');
    e.className = 'float-emoji'; e.textContent = emoji;
    e.style.left = pt.x + 'px'; e.style.top = (pt.y - 20) + 'px';
    e.style.setProperty('--dx', ((Math.random() - .5) * 80) + 'px');
    e.style.animationDelay = k * 120 + 'ms'; e.style.fontSize = (34 - k * 6) + 'px';
    fxEl.appendChild(e); setTimeout(() => e.remove(), 2200);
  }
  sfx.pop();
}

// ================= modals =================
function showModal(html) { $('modalCard').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); }
$('modal').onclick = e => { if (e.target === $('modal') && localStorage.feltName) closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && localStorage.feltName) closeModal(); });

function askName(cb) {
  showModal(`<h3>⚡ Welcome to Haste Casino</h3><form id="nameForm"><label>What should we call you?<input id="nameIn" maxlength="16" required autofocus></label>
    <div class="row"><button class="btn primary">Let's go</button></div></form>`);
  $('nameForm').onsubmit = e => { e.preventDefault(); localStorage.feltName = $('nameIn').value.trim(); closeModal(); cb(); };
}
function openSit(seat) {
  showModal(`<h3>Take seat ${seat + 1}</h3><form id="sitForm">
    <label>Name<input id="sitName" maxlength="16" required value="${esc(localStorage.feltName || '')}"></label>
    <label>Buy-in<input id="sitBuy" type="number" min="1" value="${S.settings.startingStack}"></label>
    <div class="row"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">Sit down</button></div></form>`);
  $('sitBuy').focus();
  $('sitForm').onsubmit = e => {
    e.preventDefault();
    const n = $('sitName').value.trim();
    if (n !== localStorage.feltName) { localStorage.feltName = n; socket.emit('setName', n); }
    socket.emit('sit', { seat, buyIn: $('sitBuy').value });
    closeModal();
  };
}
$('copyLink').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); toast('Invite link copied! Send it to your friends', true); }
  catch { prompt('Copy this link:', location.href); }
};
$('standBtn').onclick = () => { if (confirm('Leave your seat? Your chips are recorded in the ledger.')) socket.emit('stand'); };
$('sitOutBtn').onclick = () => { const m = S.seats[S.me.seat]; socket.emit('sitOut', !m.sittingOut); };
$('soundBtn').onclick = () => { localStorage.hasteSound = prefs.sound ? '0' : '1'; renderTopButtons(); sfx.pop(); };
$('rebuyBtn').onclick = () => {
  showModal(`<h3>Add chips</h3><form id="rbForm"><label>Amount<input id="rbAmt" type="number" min="1" value="${S.settings.startingStack}"></label>
    <p class="note">Chips are added between hands and recorded in the ledger.</p>
    <div class="row"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">Add chips</button></div></form>`);
  $('rbForm').onsubmit = e => { e.preventDefault(); socket.emit('rebuy', $('rbAmt').value); closeModal(); };
};
$('themeBtn').onclick = () => {
  const felts = { emerald: '#23a26f', sapphire: '#2f6fd6', crimson: '#c2304a', violet: '#7c4ddb', midnight: '#2c3348' };
  showModal(`<h3>Table style</h3><div class="themes">${Object.entries(felts).map(([k, c]) =>
    `<div class="swatch ${prefs.felt === k ? 'on' : ''}" data-k="${k}" title="${k}" style="background:radial-gradient(circle,${c},#000a)"></div>`).join('')}</div>
    <label style="display:flex;gap:10px;align-items:center;margin-top:18px;color:var(--text)"><input type="checkbox" id="fourColor" ${prefs.four ? 'checked' : ''} style="width:auto"> Four-colour deck (blue ♦, green ♣)</label>
    <div class="row"><button class="btn primary" onclick="closeModal()">Done</button></div>`);
  document.querySelectorAll('.swatch').forEach(s => s.onclick = () => {
    localStorage.hasteFelt = s.dataset.k; document.body.dataset.felt = s.dataset.k;
    document.querySelectorAll('.swatch').forEach(x => x.classList.toggle('on', x === s));
  });
  $('fourColor').onchange = e => {
    localStorage.feltFour = e.target.checked ? '1' : '0';
    document.querySelectorAll('.card[data-code]').forEach(c => setFace(c, c.dataset.code));
  };
};
$('ledgerBtn').onclick = () => {
  const rows = [...S.ledger].sort((a, b) => b.net - a.net).map(l => `<tr><td>${esc(l.name)}</td><td>${fmt(l.buyIn)}</td><td>${fmt(l.cashOut)}</td><td>${fmt(l.stack)}</td>
    <td class="${l.net > 0 ? 'pos' : l.net < 0 ? 'neg' : ''}">${l.net > 0 ? '+' : ''}${fmt(l.net)}</td></tr>`).join('');
  showModal(`<h3>📒 Ledger</h3>${rows ? `<table><tr><th>Player</th><th>Bought in</th><th>Cashed out</th><th>On table</th><th>Net</th></tr>${rows}</table>` : '<p class="note">Nobody has bought in yet.</p>'}
    <p class="note">Play chips only. Use this to see who's up at the end of the night.</p>
    <div class="row"><button class="btn" onclick="closeModal()">Close</button></div>`);
};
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
    <div class="row" style="justify-content:space-between">
      ${st.running && !st.paused ? `<button class="btn" onclick="socket.emit('host:pause');closeModal()">⏸ Pause after this hand</button>`
        : `<button class="btn" onclick="socket.emit('host:start');closeModal()">▶ Start / resume</button>`}
      <button class="btn primary" onclick="socket.emit('host:settings',{sb:$('hsSb').value,bb:$('hsBb').value,turnTime:$('hsTt').value});closeModal()">Save</button>
    </div>
    <h3 style="margin-top:22px">Players</h3>
    ${players ? `<table>${players}</table>` : '<p class="note">No one seated.</p>'}
    <p class="note">Stack changes apply between hands and are recorded in the ledger.</p>
    <div class="row"><button class="btn" onclick="closeModal()">Close</button></div>`);
};

let toastTimer;
function toast(msg, ok) {
  const t = $('toast'); t.textContent = msg; t.style.background = ok ? 'var(--green)' : 'var(--red)';
  t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

tallMQ.addEventListener('change', () => { if (S) { P = S; render(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !(S && S.me && S.me.legal)) document.title = 'Haste Casino · Table'; });
