// Sketch Clash: draw-and-guess for up to 30 players. One player draws a secret word while everyone else
// types guesses. Faster guesses score more; the artist scores for each player who gets it.
// Drawing is sent as small operations (stroke pieces, fills) that every browser replays on an 800x600 canvas.
const crypto = require('crypto');

const MAX_PLAYERS = 30;
const CHOOSE_MS = 12000;
const REVEAL_MS = 5000;
const W = 800, H = 600;
const PALETTE = ['#111111', '#ffffff', '#7a7a7a', '#c0392b', '#e67e22', '#f1c40f', '#27ae60', '#16a085', '#2980b9', '#8e44ad', '#ff7ab6', '#8b5a2b', '#f5cba7', '#1abc9c'];
const SIZES = [4, 9, 18, 34];
const MAX_POINTS = 60000; // numbers kept per drawing, so a scribbler cannot fill the server's memory

const PACKS = {
  classic: { name: 'Classic', words: `apple,banana,pizza,burger,ice cream,cake,donut,cookie,carrot,watermelon,cheese,egg,sandwich,popcorn,cupcake,
    cat,dog,fish,bird,horse,cow,pig,chicken,duck,rabbit,frog,snake,turtle,lion,tiger,elephant,giraffe,monkey,zebra,penguin,owl,shark,whale,octopus,crab,spider,butterfly,bee,snail,dinosaur,dragon,unicorn,
    house,castle,bridge,tower,church,lighthouse,tent,igloo,pyramid,windmill,school,hospital,
    car,bus,train,airplane,helicopter,rocket,boat,ship,bicycle,motorcycle,tractor,submarine,skateboard,
    sun,moon,star,cloud,rain,rainbow,snowman,lightning,volcano,mountain,island,beach,tree,flower,cactus,mushroom,leaf,river,waterfall,tornado,
    phone,laptop,television,camera,clock,lamp,chair,table,bed,door,window,key,umbrella,glasses,hat,shoe,sock,shirt,crown,ring,backpack,scissors,pencil,book,guitar,drum,piano,trumpet,
    ball,kite,balloon,robot,ghost,alien,pirate,ninja,wizard,mermaid,vampire,zombie,knight,king,queen,clown,
    football,basketball,tennis,swimming,skiing,fishing,camping,birthday,wedding,party,
    toothbrush,soap,ladder,hammer,anchor,sword,shield,bow,arrow,treasure,map,compass,candle,fire,bomb,magnet,trophy,medal,
    heart,smile,eye,hand,foot,nose,ear,skeleton,brain,tooth,bone`.split(',') },
  pinoy: { name: 'Pinoy', words: `jeepney,tricycle,kalesa,bangka,bahay kubo,sari-sari store,halo-halo,lechon,adobo,sinigang,balut,taho,puto,bibingka,
    kakanin,lumpia,pancit,turon,mango,coconut,calamansi,rice cooker,rice,carabao,tarsier,eagle,parol,karaoke,videoke,tsinelas,banig,
    walis tingting,fiesta,basketball,sabong,tabo,electric fan,banana cue,fishball,ube,palayok,salakot,barong,terno,
    volcano,rice terraces,beach,island,typhoon,umbrella,nipa hut,church,lechon kawali,sorbetes,piso,jollijeep`.split(',') },
};
const MORE = require('./sketch-words');
PACKS.classic.words.push(...MORE.CLASSIC_MORE);
PACKS.pinoy.words.push(...MORE.PINOY_MORE);

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
// one copy of each word, however it is spaced or spelled with accents
for (const p of Object.values(PACKS)) {
  const seen = new Set();
  p.words = p.words.map(w => w.trim().toLowerCase()).filter(w => w && !seen.has(norm(w)) && seen.add(norm(w)));
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const pick = (arr, n) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };

class SketchGame {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.type = 'sketch';
    this.hostId = hostId;
    this.settings = { drawTime: 80, turns: 'all', pack: 'classic', custom: [], maxPlayers: MAX_PLAYERS };
    this.setSettings(opts);
    this.players = {};
    this.phase = 'lobby'; // lobby | choose | draw | reveal | final
    this.round = 0;
    this.turn = 0;        // drawing number in this game (1-based)
    this.totalTurns = 0;
    this.queue = [];
    this.drawer = null;
    this.choices = [];
    this.word = '';
    this.revealed = new Set();
    this.guessed = [];    // ids in the order they guessed
    this.ops = []; this.points = 0;
    this.msgs = []; this.msgN = 0;
    this.deadline = 0; this.drawStart = 0;
    this.used = new Set();
    this.result = null; this.last = null;
    this.gameNo = 0;
    this.clock = () => Date.now();
  }

  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }

  join(id, name) {
    const p = this.players[id];
    if (p) { p.connected = true; if (name) p.name = name; return null; }
    if (Object.keys(this.players).length >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} players max)`;
    this.players[id] = { id, name, connected: true, score: 0, drew: 0, guesses: 0 };
    if (this.phase !== 'lobby') this.sys(`${name} joined`);
    return null;
  }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    delete this.players[id];
    this.queue = this.queue.filter(x => x !== id);
    if (id === this.drawer && (this.phase === 'draw' || this.phase === 'choose')) this.endTurn();
    return null;
  }
  setSettings({ drawTime, turns, pack, custom } = {}) {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'Change the settings when this game ends';
    drawTime = Math.floor(Number(drawTime));
    if ([45, 60, 80, 100, 120].includes(drawTime)) this.settings.drawTime = drawTime;
    if (turns === 'all' || [5, 10, 15, 20].includes(Number(turns))) this.settings.turns = turns === 'all' ? 'all' : Number(turns);
    if (PACKS[pack] || pack === 'custom' || pack === 'mix') this.settings.pack = pack;
    if (Array.isArray(custom) || typeof custom === 'string') {
      const list = (Array.isArray(custom) ? custom : custom.split(/[,\n]/)).map(w => String(w).trim().replace(/\s+/g, ' ').slice(0, 30)).filter(w => norm(w).length >= 2);
      const seen = new Set();
      this.settings.custom = list.filter(w => !seen.has(norm(w)) && seen.add(norm(w))).slice(0, 300);
    }
    return null;
  }
  wordList() {
    const s = this.settings;
    if (s.pack === 'custom') return s.custom.length >= 3 ? s.custom : PACKS.classic.words;
    if (s.pack === 'mix') return [...PACKS.classic.words, ...PACKS.pinoy.words, ...s.custom];
    return [...PACKS[s.pack].words, ...(s.custom || [])];
  }

  // ----- chat -----
  push(m) { m.n = ++this.msgN; m.at = this.clock(); this.msgs.push(m); if (this.msgs.length > 80) this.msgs.shift(); }
  sys(text, cls = 'sys') { this.push({ kind: cls, text }); }

  // ----- flow -----
  start() {
    if (this.phase !== 'lobby' && this.phase !== 'final') return 'A game is already running';
    const here = Object.values(this.players).filter(p => p.connected);
    if (here.length < 2) return 'You need at least 2 players';
    if (this.settings.pack === 'custom' && this.settings.custom.length < 3) return 'Add at least 3 custom words (or pick another word pack)';
    for (const p of Object.values(this.players)) Object.assign(p, { score: 0, drew: 0, guesses: 0 });
    this.gameNo++;
    this.turn = 0;
    this.totalTurns = this.settings.turns === 'all' ? here.length : this.settings.turns;
    this.queue = [];
    this.used = new Set();
    this.result = null;
    this.msgs = [];
    this.sys(`New game: ${this.totalTurns} drawings, ${this.settings.drawTime}s each. Good luck!`);
    this.nextTurn();
    return null;
  }
  nextTurn() {
    if (this.turn >= this.totalTurns) return this.finish();
    // Whoever has drawn least goes next; ties in join order.
    this.queue = this.queue.filter(id => this.players[id]?.connected);
    if (!this.queue.length) this.queue = pick(Object.values(this.players).filter(p => p.connected).map(p => p.id), 99).sort((a, b) => this.players[a].drew - this.players[b].drew);
    if (!this.queue.length) return this.finish();
    this.drawer = this.queue.shift();
    this.turn++;
    const pool = this.wordList().filter(w => !this.used.has(norm(w)));
    this.choices = pick(pool.length >= 3 ? pool : this.wordList(), 3);
    this.word = ''; this.revealed = new Set(); this.guessed = []; this.ops = []; this.points = 0;
    this.phase = 'choose';
    this.deadline = this.clock() + CHOOSE_MS;
    this.round++;
    return null;
  }
  choose(id, idx) {
    if (this.phase !== 'choose' || id !== this.drawer) return null;
    const w = this.choices[Math.floor(Number(idx))];
    if (!w) return null;
    this.word = w;
    this.used.add(norm(w));
    this.phase = 'draw';
    this.drawStart = this.clock();
    this.deadline = this.drawStart + this.settings.drawTime * 1000;
    this.players[id].drew++;
    this.sys(`${this.players[id].name} is drawing!`);
    this.round++;
    return null;
  }
  guessers() { return Object.values(this.players).filter(p => p.connected && p.id !== this.drawer); }

  guess(id, raw) {
    const p = this.players[id];
    const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!p || !text) return null;
    const g = norm(text), w = norm(this.word);
    if (this.phase === 'draw' && id === this.drawer) {
      if (w && g.includes(w)) return "You can't type the word!";
      this.push({ kind: 'chat', from: id, name: p.name, text, drawer: true });
      return 'ok';
    }
    if (this.phase === 'draw' && !this.guessed.includes(id)) {
      p.guesses++;
      if (g === w) {
        const left = Math.max(0, this.deadline - this.clock()) / (this.settings.drawTime * 1000);
        const pts = Math.round(60 + 400 * left) + (this.guessed.length === 0 ? 60 : 0);
        p.score += pts;
        this.guessed.push(id);
        const d = this.players[this.drawer];
        if (d) d.score += 45;
        this.push({ kind: 'correct', from: id, name: p.name, text: `${p.name} guessed the word! +${pts}`, pts });
        this.round++;
        if (this.guessers().every(q => this.guessed.includes(q.id))) this.endTurn();
        return 'ok';
      }
      if (w.length >= 4 && (lev(g, w) === 1 || (g.length >= 4 && w.includes(g) && g.length >= w.length - 2))) {
        this.push({ kind: 'close', to: id, text: `"${text}" is close!` });
      }
      this.push({ kind: 'chat', from: id, name: p.name, text });
      return 'ok';
    }
    // Players who already know the word chat among themselves.
    const secret = this.phase === 'draw' && this.guessed.includes(id);
    this.push({ kind: 'chat', from: id, name: p.name, text, secret });
    return 'ok';
  }

  // A drawing operation from the artist. Returns the stored op (to relay) or null.
  draw(id, op) {
    if (this.phase !== 'draw' || id !== this.drawer || !op || typeof op !== 'object') return null;
    const c = PALETTE.includes(op.c) ? op.c : null;
    if (op.t === 's') {
      const w = SIZES.includes(op.w) ? op.w : null;
      if (!w || (!c && op.c !== 'erase') || !Array.isArray(op.p) || op.p.length < 2 || op.p.length > 400) return null;
      const pts = op.p.slice(0, op.p.length & ~1).map((v, i) => Math.max(0, Math.min(i % 2 ? H : W, Math.round(Number(v) || 0))));
      if (this.points + pts.length > MAX_POINTS) return null;
      this.points += pts.length;
      const out = { t: 's', g: Math.floor(Number(op.g)) || 0, c: op.c, w, p: pts };
      this.ops.push(out);
      return out;
    }
    if (op.t === 'f' && c) {
      const out = { t: 'f', g: Math.floor(Number(op.g)) || 0, c, x: Math.max(0, Math.min(W - 1, Math.round(Number(op.x) || 0))), y: Math.max(0, Math.min(H - 1, Math.round(Number(op.y) || 0))) };
      if (this.ops.length > 3000) return null;
      this.ops.push(out);
      return out;
    }
    return null;
  }
  undo(id) {
    if (this.phase !== 'draw' || id !== this.drawer || !this.ops.length) return false;
    const g = this.ops[this.ops.length - 1].g;
    while (this.ops.length && this.ops[this.ops.length - 1].g === g) this.ops.pop();
    return true;
  }
  clear(id) {
    if (this.phase !== 'draw' || id !== this.drawer) return false;
    this.ops = []; this.points = 0;
    return true;
  }

  endTurn() {
    if (this.phase !== 'draw' && this.phase !== 'choose') return;
    const d = this.players[this.drawer];
    this.last = { turn: this.turn, word: this.word || this.choices[0] || '', drawer: this.drawer, guessed: [...this.guessed] };
    if (this.phase === 'choose') this.sys(`${d ? d.name : 'The artist'} ran out of time to choose.`);
    else this.sys(`The word was "${this.word}". ${this.guessed.length ? `${this.guessed.length} got it.` : 'Nobody got it!'}`, 'reveal');
    this.phase = 'reveal';
    this.deadline = this.clock() + REVEAL_MS;
    this.round++;
  }
  finish() {
    const rows = Object.values(this.players).filter(p => p.drew || p.score || p.guesses).map(p => ({ id: p.id, name: p.name, score: p.score }));
    rows.sort((a, b) => b.score - a.score);
    rows.forEach((r, i) => { r.place = i && r.score === rows[i - 1].score ? rows[i - 1].place : i + 1; });
    this.result = { id: `${this.id}:${this.gameNo}`, standings: rows, winners: rows[0] && rows[0].score > 0 ? rows.filter(r => r.place === 1).map(r => r.id) : [], played: this.turn };
    this.phase = 'final';
    this.drawer = null;
    this.round++;
    return null;
  }

  // The word with letters hidden; hints uncover letters as time runs out.
  mask() {
    return [...this.word].map((ch, i) => (/[a-z0-9]/i.test(ch) && !this.revealed.has(i) ? '_' : ch)).join('');
  }
  tick() {
    const now = this.clock();
    if (this.phase === 'choose' && now >= this.deadline) { this.choose(this.drawer, crypto.randomInt(this.choices.length)); return true; }
    if (this.phase === 'draw') {
      if (!this.players[this.drawer]?.connected || now >= this.deadline || !this.guessers().length) { this.endTurn(); return true; }
      // Hints: up to a third of the letters, spread over the second half of the turn.
      const letters = [...this.word].map((ch, i) => (/[a-z0-9]/i.test(ch) ? i : -1)).filter(i => i >= 0);
      const maxHints = Math.floor(letters.length / 3);
      const frac = (now - this.drawStart) / (this.deadline - this.drawStart);
      const want = frac < 0.5 ? 0 : Math.min(maxHints, Math.floor((frac - 0.5) / 0.5 * (maxHints + 1)));
      if (this.revealed.size < want) {
        const hidden = letters.filter(i => !this.revealed.has(i));
        this.revealed.add(hidden[crypto.randomInt(hidden.length)]);
        this.round++;
        return true;
      }
    }
    if (this.phase === 'reveal' && now >= this.deadline) { this.nextTurn(); return true; }
    return false;
  }

  viewFor(id) {
    const P = x => this.pub(x), me = this.players[id];
    const knows = id === this.drawer || this.guessed.includes(id) || this.phase === 'reveal' || this.phase === 'final';
    const v = {
      kind: 'sketch', type: 'sketch', id: this.id, phase: this.phase, round: this.round, isHost: id === this.hostId,
      settings: { ...this.settings, custom: id === this.hostId ? this.settings.custom : undefined, customCount: this.settings.custom.length },
      packs: Object.fromEntries(Object.entries(PACKS).map(([k, p]) => [k, { name: p.name, count: p.words.length }])),
      palette: PALETTE, sizes: SIZES, serverTime: this.clock(), deadline: this.deadline || null,
      turn: this.turn, totalTurns: this.totalTurns, drawer: this.drawer ? P(this.drawer) : null, opsN: this.ops.length,
      hint: this.phase === 'draw' ? this.mask() : this.phase === 'choose' ? '' : null,
      word: (this.phase === 'draw' && knows) ? this.word : null,
      choices: this.phase === 'choose' && id === this.drawer ? this.choices : null,
      guessed: this.guessed.map(P),
      players: Object.values(this.players).map(p => ({ id: P(p.id), name: p.name, connected: p.connected, score: p.score, drawing: p.id === this.drawer, guessed: this.guessed.includes(p.id) })),
      msgs: this.msgs.filter(m => (!m.to || m.to === id) && (!m.secret || knows)).map(m => ({ n: m.n, kind: m.kind, name: m.name, text: m.text, from: m.from ? P(m.from) : null, secret: !!m.secret, drawer: !!m.drawer })),
    };
    if (this.last && (this.phase === 'reveal' || this.phase === 'final')) v.last = { ...this.last, drawer: P(this.last.drawer), guessed: this.last.guessed.map(P) };
    if (me) v.me = { id: P(id), name: me.name, score: me.score };
    if (this.result) v.result = { ...this.result, winners: this.result.winners.map(P), standings: this.result.standings.map(s => ({ ...s, id: P(s.id) })) };
    return v;
  }
}

module.exports = { SketchGame, PACKS, PALETTE, SIZES, norm, lev, MAX_PLAYERS, W, H };
