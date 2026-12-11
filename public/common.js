/* Haste Casino · shared client code (sound, cards, chips, chat, modals). Loaded before each game page. */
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
  get felt() { return localStorage.hasteFelt || 'emerald'; },
  get cards() { return ['normal', 'large', 'huge'].includes(localStorage.hasteCards) ? localStorage.hasteCards : 'large'; }
};
document.body.dataset.felt = prefs.felt;
document.body.dataset.cards = prefs.cards;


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

const tableEl = $('table'), fxEl = $('fx');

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
  seatBox(i).querySelectorAll('.bubble').forEach(b => b.remove());
  const b = document.createElement('div'); b.className = 'bubble'; b.textContent = msg;
  seatBox(i).appendChild(b); setTimeout(() => b.remove(), 4000);
});
const seatOf = id => S ? S.seats.findIndex(p => p && p.id === id) : -1;

const hue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const initials = n => n.startsWith('🤖') ? '🤖' : n.split(/\s+/).filter(Boolean).map(w => [...w][0]).join('').slice(0, 2).toUpperCase();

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
  const pt = i >= 0 ? pointOf(seatAnchor(i)) : { x: tableEl.clientWidth / 2, y: tableEl.clientHeight };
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
$('soundBtn').onclick = () => { localStorage.hasteSound = prefs.sound ? '0' : '1'; if (typeof renderTopButtons === 'function') renderTopButtons(); sfx.pop(); };
$('rebuyBtn').onclick = () => {
  showModal(`<h3>Add chips</h3><form id="rbForm"><label>Amount<input id="rbAmt" type="number" min="1" value="${S.settings.startingStack}"></label>
    <p class="note">Chips are added between hands and recorded in the ledger.</p>
    <div class="row"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">Add chips</button></div></form>`);
  $('rbForm').onsubmit = e => { e.preventDefault(); socket.emit('rebuy', $('rbAmt').value); closeModal(); };
};
$('themeBtn').onclick = () => {
  const felts = { emerald: ['#2a8a5e', 'Verdant Grove'], crimson: ['#b0302a', 'Ember Pit'], sapphire: ['#2f6fc0', 'Frozen Abyss'],
    violet: ['#7a45c8', 'Arcane Sanctum'], midnight: ['#3a3640', 'Obsidian'] };
  showModal(`<h3>Arena style</h3><div class="themes">${Object.entries(felts).map(([k, [c, label]]) =>
    `<div class="swatch-wrap"><div class="swatch ${prefs.felt === k ? 'on' : ''}" data-k="${k}" title="${label}" style="background:radial-gradient(circle,${c},#000c)"></div><small>${label}</small></div>`).join('')}</div>
    <label style="display:flex;gap:10px;align-items:center;margin-top:18px;color:var(--text)"><input type="checkbox" id="fourColor" ${prefs.four ? 'checked' : ''} style="width:auto"> Four-colour deck (blue ♦, green ♣)</label>
    <label style="margin-top:16px">Card size</label>
    <div class="seg-pick" id="cardSize">${[['normal', 'Normal'], ['large', 'Large'], ['huge', 'Huge']].map(([k, l]) => `<button type="button" class="btn ${prefs.cards === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="row"><button class="btn primary" onclick="closeModal()">Done</button></div>`);
  $('cardSize').onclick = e => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    localStorage.hasteCards = b.dataset.k; document.body.dataset.cards = b.dataset.k;
    $('cardSize').querySelectorAll('.btn').forEach(x => x.classList.toggle('on', x === b));
  };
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
let toastTimer;
function toast(msg, ok) {
  const t = $('toast'); t.textContent = msg; t.style.background = ok ? 'var(--green)' : 'var(--red)';
  t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && !(S && S.me && S.me.legal)) document.title = 'Haste Casino · Table'; });

// ================= ranks =================
// Medal badge: a shield in the tier colour with stars underneath.
function medalSVG(r, size = 22) {
  if (!r) return '';
  const stars = '★'.repeat(r.stars);
  return `<span class="medal" title="${esc(r.tier)} ${'★'.repeat(r.stars)} · ${fmt(r.mmr)} MMR" style="--tc:${r.color}">
    <svg viewBox="0 0 24 26" width="${size}" height="${size * 26 / 24}"><path d="M12 1 22 5v8c0 6-4.5 10.5-10 12C6.5 23.5 2 19 2 13V5z" fill="var(--tc)" stroke="#0008" stroke-width="1.2"/>
    <path d="M12 4.5 19 7.3v5.8c0 4.4-3.1 7.8-7 9-3.9-1.2-7-4.6-7-9V7.3z" fill="#0004"/>
    <path d="M12 8l1.6 3.3 3.6.5-2.6 2.5.6 3.6L12 16.2l-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#fff" opacity=".92"/></svg>
    <i>${stars}</i></span>`;
}
function floatText(pt, text, color) {
  const e = document.createElement('div');
  e.className = 'float-text'; e.textContent = text; e.style.color = color;
  e.style.left = pt.x + 'px'; e.style.top = pt.y + 'px';
  fxEl.appendChild(e); setTimeout(() => e.remove(), 2200);
}
// Show "+12 MMR" over each player once per settled round.
let lastRankRound = null;
function showRankChanges(st) {
  const lc = st.rankChanges;
  if (!lc) return;
  const key = lc.round + ':' + JSON.stringify(lc.changes);
  if (lastRankRound === null) { lastRankRound = key; return; }
  if (key === lastRankRound) return;
  lastRankRound = key;
  setTimeout(() => {
    for (const [id, ch] of Object.entries(lc.changes)) {
      const i = seatOf(id); if (i < 0 || !ch) continue;
      const pt = pointOf(seatAnchor(i));
      floatText({ x: pt.x, y: pt.y - 30 }, `${ch > 0 ? '+' : ''}${ch} MMR`, ch > 0 ? '#6be4a3' : '#ff7a7a');
    }
  }, 1400);
}
function renderRankPill(st) {
  const el = $('rankPill');
  if (!el || !st.myRank) return;
  const r = st.myRank;
  const html = `${medalSVG(r, 16)}<span>${esc(r.tier)}</span><b>${fmt(r.mmr)}</b>`;
  if (el.innerHTML !== html) el.innerHTML = html;
}
const GAME_LABEL = { holdem: "Texas Hold'em", lucky9: 'Lucky 9', blackjack: 'Blackjack', baccarat: 'Baccarat' };

// ================= dealer picker (host settings) =================
function dealerPickerHTML(cur) {
  return `<div class="dealer-pick" id="dealerPick">${['lyra', 'raprap'].map(k => `<button type="button" class="dp ${cur === k ? 'on' : ''}" data-d="${k}">
    <div class="dp-art">${DEALER_ART[k]}</div><span>${k === 'raprap' ? 'Raprap' : 'Lyra'}</span></button>`).join('')}</div>`;
}
function bindDealerPicker() {
  document.querySelectorAll('#dealerPick .dp').forEach(b => b.onclick = () =>
    document.querySelectorAll('#dealerPick .dp').forEach(x => x.classList.toggle('on', x === b)));
}
function pickedDealer() { const b = document.querySelector('#dealerPick .dp.on'); return b ? b.dataset.d : undefined; }
