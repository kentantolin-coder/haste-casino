// Quiz Battle engine: a host builds questions, players answer on their own devices.
// Plain state + injectable clock; timed steps are deadlines run by tick() (same pattern as the card games).
const crypto = require('crypto');
const MAX_PLAYERS = 30;
const MAX_QUESTIONS = 50;
const MAX_IMAGES = 80;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;
const INTRO_MS = 3500;
const AUTO_REVEAL_MS = 6000;
const AUTO_BOARD_MS = 6000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
// Lower case, no accents, no punctuation, single spaces: "  Mt. Everest! " → "mt everest"
const normalize = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

const imgId = v => (typeof v === 'string' && /^[\w-]{6,40}$/.test(v) ? v : null);

function cleanQuestion(q) {
  if (!q || typeof q !== 'object') return null;
  const type = ['mc', 'tf', 'type'].includes(q.type) ? q.type : 'mc';
  const out = {
    type,
    text: str(q.text, 240),
    image: imgId(q.image),
    blur: !!q.blur && !!imgId(q.image),        // blur the question picture until the answer is shown
    revealImage: imgId(q.revealImage),         // picture shown with the answer
    revealText: str(q.revealText, 160),        // note shown with the answer
    time: Math.min(120, Math.max(5, Math.floor(Number(q.time)) || 20)),
    points: [0, 1, 2].includes(Number(q.points)) ? Number(q.points) : 1,
  };
  if (type === 'mc') {
    const opts = (Array.isArray(q.options) ? q.options : []).slice(0, 4).map(o => str(o, 90));
    while (opts.length < 2) opts.push('');
    out.options = opts;
    out.correct = [...new Set((Array.isArray(q.correct) ? q.correct : [q.correct]).map(Number))]
      .filter(i => Number.isInteger(i) && i >= 0 && i < opts.length);
  } else if (type === 'tf') {
    out.options = ['True', 'False'];
    out.correct = [Number(q.correct?.[0] ?? q.correct) === 1 ? 1 : 0];
  } else {
    out.accept = (Array.isArray(q.accept) ? q.accept : [q.accept]).map(a => str(a, 60)).filter(Boolean).slice(0, 6);
  }
  return out;
}

// Problems that stop a question from being played (shown to the host before starting).
function problemsOf(q, i) {
  const n = `Question ${i + 1}`;
  if (!q.text && !q.image) return `${n} needs text or a picture`;
  if (q.type === 'mc') {
    const filled = q.options.filter(Boolean).length;
    if (filled < 2) return `${n} needs at least 2 answers`;
    if (!q.correct.length) return `${n}: tick the correct answer`;
    if (q.correct.some(c => !q.options[c])) return `${n}: the correct answer is empty`;
  }
  if (q.type === 'type' && !q.accept.length) return `${n}: add an accepted answer`;
  return null;
}

const { Teams, TeamModeMixin } = require('./teams');

class QuizGame {
  constructor(id, hostId, opts = {}) {
    this.id = id;
    this.type = 'quiz';
    this.hostId = hostId;
    this.title = str(opts.title, 60) || 'Quiz Battle';
    this.settings = { auto: false, maxPlayers: MAX_PLAYERS };
    this.questions = [];
    this.images = new Map(); // id -> { mime, buf }
    this.players = {};
    this.kicked = new Set();
    this.phase = 'lobby'; // lobby | intro | question | reveal | board | final
    this.qi = -1;
    this.answers = {}; // playerId -> { choice, text, ms, correct, points }
    this.pending = null; // { kind, at }
    this.qStart = 0;
    this.deadline = 0;
    this.round = 0; // bumps on every phase change so clients can animate
    this.gameNo = 0;
    this.played = 0; // questions revealed this game
    this.result = null; // final standings, winners and awards
    this.teams = new Teams(); // team mode: a team's score is the average of its members'
    this.clock = () => Date.now();
  }
  canEditTeams() { return this.editable(); }
  teamCount() { return Object.keys(this.players).length; }

  // ----- players -----
  join(id, name) {
    if (id === this.hostId) { this.hostName = name; return null; }
    if (this.kicked.has(id)) return 'The host removed you from this quiz';
    const p = this.players[id];
    if (p) { p.connected = true; return null; }
    if (Object.keys(this.players).length >= this.settings.maxPlayers) return `This quiz is full (${this.settings.maxPlayers} players max)`;
    this.players[id] = { id, name: this.uniqueName(name), score: 0, streak: 0, best: 0, correct: 0, correctMs: 0, connected: true, last: 0, prevRank: 0 };
    if (!this.editable()) this.teams.add(id);
    return null;
  }
  uniqueName(name, self) {
    const taken = new Set(Object.values(this.players).filter(p => p.id !== self).map(p => p.name.toLowerCase()));
    let n = name, k = 2;
    while (taken.has(n.toLowerCase())) n = `${name.slice(0, 13)} ${k++}`;
    return n;
  }
  rename(id, name) {
    if (id === this.hostId) { this.hostName = name; return; }
    const p = this.players[id];
    if (p) p.name = this.uniqueName(name, id);
  }
  // Public tag for a player. Private ids are never sent to other people, or they could join as that player.
  pub(id) {
    this.salt ||= crypto.randomBytes(8).toString('hex');
    return crypto.createHash('sha256').update(this.salt + id).digest('base64url').slice(0, 12);
  }
  byPub(tag) { return Object.keys(this.players).find(id => this.pub(id) === tag); }
  kick(tag) {
    const id = this.byPub(tag);
    if (!id) return 'No such player';
    delete this.players[id];
    delete this.answers[id];
    this.teams.remove(id);
    this.kicked.add(id);
    return null;
  }

  // ----- editing (host, only outside a running game) -----
  editable() { return this.phase === 'lobby' || this.phase === 'final'; }
  save({ title, questions, auto } = {}) {
    if (!this.editable()) return 'Finish the game before editing';
    if (title != null) this.title = str(title, 60) || 'Quiz Battle';
    if (typeof auto === 'boolean') this.settings.auto = auto;
    if (Array.isArray(questions)) this.questions = questions.slice(0, MAX_QUESTIONS).map(cleanQuestion).filter(Boolean);
    return null;
  }
  addImage(dataUrl, newId) {
    if (!this.editable()) return { error: 'Finish the game before editing' };
    const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!m || !IMAGE_TYPES.includes(m[1])) return { error: 'Use a JPG, PNG, WEBP or GIF picture' };
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return { error: 'Picture is too big (2 MB max)' };
    if (this.images.size >= MAX_IMAGES) this.pruneImages();
    let total = 0;
    for (const im of this.images.values()) total += im.buf.length;
    if (this.images.size >= MAX_IMAGES || total + buf.length > MAX_TOTAL_IMAGE_BYTES) return { error: 'Too many pictures in this quiz' };
    this.images.set(newId, { mime: m[1], buf });
    return { id: newId };
  }
  pruneImages() {
    const used = new Set(this.questions.flatMap(q => [q.image, q.revealImage]).filter(Boolean));
    for (const k of this.images.keys()) if (!used.has(k)) this.images.delete(k);
  }
  problems() {
    if (!this.questions.length) return 'Add at least one question';
    for (let i = 0; i < this.questions.length; i++) {
      const p = problemsOf(this.questions[i], i);
      if (p) return p;
      if (this.questions[i].image && !this.images.has(this.questions[i].image)) return `Question ${i + 1}: picture is missing, add it again`;
      if (this.questions[i].revealImage && !this.images.has(this.questions[i].revealImage)) return `Question ${i + 1}: answer picture is missing, add it again`;
    }
    return null;
  }

  // ----- flow -----
  start() {
    if (!this.editable()) return 'The quiz is already running';
    const err = this.problems();
    if (err) return err;
    if (!Object.keys(this.players).length) return 'Wait for at least one player to join';
    if (this.teams.on && Object.keys(this.players).length < 4) return 'Team mode needs at least 4 players';
    if (this.teams.on) this.teams.form(Object.keys(this.players)); else this.teams.reset();
    this.pruneImages();
    for (const p of Object.values(this.players)) Object.assign(p, { score: 0, streak: 0, best: 0, correct: 0, correctMs: 0, last: 0, prevRank: 0 });
    this.gameNo++;
    this.played = 0;
    this.result = null;
    this.qi = -1;
    this.nextQuestion();
    return null;
  }
  setPhase(phase, pendingMs) {
    this.phase = phase;
    this.round++;
    this.pending = pendingMs ? { kind: phase, at: this.clock() + pendingMs } : null;
  }
  nextQuestion() {
    this.qi++;
    this.answers = {};
    for (const p of Object.values(this.players)) p.last = 0;
    this.setPhase('intro', INTRO_MS);
  }
  openQuestion() {
    const q = this.questions[this.qi];
    this.qStart = this.clock();
    this.deadline = this.qStart + q.time * 1000;
    this.setPhase('question');
  }
  answer(id, payload = {}) {
    const p = this.players[id];
    if (!p) return 'Join the quiz to answer';
    if (this.phase !== 'question') return null;
    if (this.answers[id]) return 'Already answered';
    const q = this.questions[this.qi];
    const ms = Math.max(0, this.clock() - this.qStart);
    let a;
    if (q.type === 'type') {
      const text = str(payload.text, 60);
      if (!text) return 'Type an answer';
      a = { text, correct: q.accept.some(x => normalize(x) === normalize(text)) };
    } else {
      const choice = Math.floor(Number(payload.choice));
      if (!(choice >= 0 && choice < q.options.length) || !q.options[choice]) return 'Pick an answer';
      a = { choice, correct: q.correct.includes(choice) };
    }
    a.ms = ms;
    this.answers[id] = a;
    if (this.everyoneAnswered()) this.reveal();
    return null;
  }
  everyoneAnswered() {
    const live = Object.values(this.players).filter(p => p.connected);
    return live.length > 0 && live.every(p => this.answers[p.id]);
  }
  // Score answers and show the right answer.
  reveal() {
    if (this.phase !== 'question') return;
    const q = this.questions[this.qi];
    this.played = this.qi + 1;
    const before = this.ranking();
    for (const p of Object.values(this.players)) {
      p.prevRank = before.findIndex(x => x.id === p.id) + 1;
      const a = this.answers[p.id];
      if (a && a.correct) {
        p.streak++;
        p.correct++;
        p.correctMs += a.ms;
        p.best = Math.max(p.best, p.streak);
        const speed = 1 - Math.min(1, a.ms / (q.time * 1000)) / 2; // 1.0 instantly → 0.5 at the buzzer
        const bonus = q.points ? Math.min(p.streak - 1, 5) * 100 : 0;
        a.points = Math.round(1000 * q.points * speed) + bonus;
        a.bonus = bonus;
      } else {
        p.streak = 0;
        if (a) a.points = 0;
      }
      p.last = a ? a.points : 0;
      p.score += p.last;
    }
    this.setPhase('reveal', this.settings.auto ? AUTO_REVEAL_MS : 0);
  }
  // Host presses Next.
  next() {
    if (this.phase === 'intro') return this.openQuestion();
    if (this.phase === 'question') return this.reveal();
    if (this.phase === 'reveal') return this.qi >= this.questions.length - 1 ? this.finish() : this.setPhase('board', this.settings.auto ? AUTO_BOARD_MS : 0);
    if (this.phase === 'board') return this.nextQuestion();
  }
  end() { if (!this.editable()) this.finish(); }
  // Final standings. Equal scores share a place; everyone in 1st place is a winner.
  finish() {
    const ranked = this.ranking();
    let place = 0, prev = null;
    const standings = ranked.map((p, i) => {
      if (p.score !== prev) { place = i + 1; prev = p.score; }
      return { id: p.id, name: p.name, score: p.score, place, correct: p.correct, best: p.best,
        avgMs: p.correct ? Math.round(p.correctMs / p.correct) : null };
    });
    const winners = standings.filter(s => s.place === 1 && s.score > 0).map(s => s.id);
    const pick = (list, better) => list.reduce((a, b) => (a && !better(b, a) ? a : b), null);
    const scored = standings.filter(s => s.correct > 0);
    const awards = [];
    const fast = pick(scored, (b, a) => b.avgMs < a.avgMs);
    if (fast) awards.push({ key: 'fast', icon: '⚡', title: 'Fastest finger', id: fast.id, name: fast.name, detail: `${(fast.avgMs / 1000).toFixed(1)}s per correct answer` });
    const streak = pick(scored, (b, a) => b.best > a.best);
    if (streak && streak.best > 1) awards.push({ key: 'streak', icon: '🔥', title: 'Hot streak', id: streak.id, name: streak.name, detail: `${streak.best} correct in a row` });
    const sharp = pick(scored, (b, a) => b.correct > a.correct);
    if (sharp) awards.push({ key: 'sharp', icon: '🎯', title: 'Sharpshooter', id: sharp.id, name: sharp.name, detail: `${sharp.correct}/${this.played} correct` });
    this.result = { id: `${this.id}:${this.gameNo}`, title: this.title, played: this.played, total: this.questions.length, standings, winners, awards };
    if (this.teams.on && this.teams.list.length) {
      // teams: every member shares the team's place; the best average wins
      const ts = this.tscore();
      const rows = this.teams.list.map(t => ({ team: t, score: ts[t.i] })).sort((a, b) => b.score - a.score);
      const tr = this.teams.playerResult(this.result.id, rows, id => this.players[id]?.name || '?');
      const placeOf = Object.fromEntries(tr.standings.map(x => [x.id, x.place]));
      for (const st of standings) st.place = placeOf[st.id] ?? rows.length + 1;
      standings.sort((a, b) => a.place - b.place || b.score - a.score);
      Object.assign(this.result, { winners: tr.winners, teams: tr.teams });
    }
    this.setPhase('final');
  }
  backToLobby() { this.qi = -1; this.answers = {}; this.result = null; this.setPhase('lobby'); }

  tick() {
    const now = this.clock();
    let changed = false;
    if (this.phase === 'question' && now >= this.deadline) { this.reveal(); changed = true; }
    if (this.phase === 'question' && this.everyoneAnswered()) { this.reveal(); changed = true; }
    if (this.pending && now >= this.pending.at) {
      const k = this.pending.kind;
      this.pending = null;
      if (k === 'intro') this.openQuestion();
      else if (k === 'reveal' || k === 'board') this.next();
      changed = true;
    }
    return changed;
  }
  nextDeadline() {
    if (this.phase === 'question') return this.deadline;
    return this.pending ? this.pending.at : null;
  }

  tscore() { return this.teams.scores(id => this.players[id] ? this.players[id].score : null); }
  ranking() {
    return Object.values(this.players).sort((a, b) => b.score - a.score || b.correct - a.correct || a.name.localeCompare(b.name));
  }

  // ----- what each person sees -----
  viewFor(id) {
    const v = this.rawView(id);
    const P = x => this.pub(x);
    v.players = v.players.map(p => ({ ...p, id: P(p.id) }));
    if (v.me) v.me.id = P(id);
    if (v.board) v.board = v.board.map(b => ({ ...b, id: P(b.id) }));
    if (v.result) {
      v.result = { ...v.result, winners: v.result.winners.map(P),
        standings: v.result.standings.map(x => ({ ...x, id: P(x.id) })), awards: v.result.awards.map(a => ({ ...a, id: P(a.id) })),
        teams: v.result.teams && v.result.teams.map(t => ({ ...t, members: t.members.map(P) })) };
    }
    return v;
  }
  rawView(id) {
    const isHost = id === this.hostId;
    const me = this.players[id];
    const q = this.questions[this.qi];
    const ranked = this.ranking();
    const showResults = ['reveal', 'board', 'final'].includes(this.phase);
    const v = {
      kind: 'quiz', type: 'quiz', id: this.id, title: this.title, phase: this.phase, round: this.round,
      qi: this.qi, total: this.questions.length, isHost, hostName: this.hostName || 'Host',
      auto: this.settings.auto, maxPlayers: this.settings.maxPlayers,
      serverTime: this.clock(), nextAt: this.nextDeadline(),
      playerCount: ranked.length,
      players: ranked.map(p => ({ id: p.id, name: p.name, connected: p.connected })),
      teams: this.teamsView(id, x => this.players[x]?.name || '?'),
      tscore: this.teams.on && this.teams.list.length ? this.tscore() : null,
    };
    if (me) {
      const rank = ranked.indexOf(me) + 1;
      const ahead = ranked[rank - 2];
      v.me = { id, name: me.name, score: me.score, streak: me.streak, rank, prevRank: me.prevRank, last: me.last, correct: me.correct,
        behind: ahead ? { name: ahead.name, by: ahead.score - me.score } : null };
      const a = this.answers[id];
      if (a) v.me.answer = { choice: a.choice, text: a.text, ...(showResults ? { correct: a.correct, points: a.points || 0, bonus: a.bonus || 0 } : {}) };
    }
    if (q && this.phase !== 'lobby' && this.phase !== 'final') {
      v.question = { type: q.type, text: q.text, image: q.image ? `/quiz-img/${this.id}/${q.image}` : null, blur: q.blur, time: q.time, points: q.points };
      if (this.phase !== 'intro') {
        v.question.options = q.options || null;
        v.question.start = this.qStart;
        v.question.deadline = this.deadline;
        v.answered = Object.keys(this.answers).length;
      }
      if (showResults) {
        v.reveal = { correct: q.correct || null, accept: q.accept || null, image: q.revealImage ? `/quiz-img/${this.id}/${q.revealImage}` : null, text: q.revealText || '' };
        if (q.options) {
          v.reveal.counts = q.options.map((_, i) => Object.values(this.answers).filter(a => a.choice === i).length);
        } else {
          const tally = {};
          for (const a of Object.values(this.answers)) { const k = normalize(a.text); (tally[k] ||= { text: a.text, n: 0, correct: a.correct }).n++; }
          v.reveal.typed = Object.values(tally).sort((a, b) => b.n - a.n).slice(0, 6);
        }
        v.reveal.right = Object.values(this.answers).filter(a => a.correct).length;
        v.reveal.noAnswer = ranked.length - Object.keys(this.answers).length;
      }
    }
    if (showResults) {
      const list = this.phase === 'final' ? ranked : ranked.slice(0, 10);
      if (this.phase === 'final' && this.result) v.result = this.result;
      v.board = list.map((p, i) => ({ id: p.id, name: p.name, score: p.score, last: p.last, streak: p.streak, rank: i + 1, prevRank: p.prevRank, correct: p.correct, best: p.best }));
    }
    if (isHost && this.editable()) {
      v.edit = { title: this.title, questions: this.questions.map(q => ({ ...q, imageUrl: q.image ? `/quiz-img/${this.id}/${q.image}` : null, revealImageUrl: q.revealImage ? `/quiz-img/${this.id}/${q.revealImage}` : null })), problem: this.problems() };
    }
    return v;
  }
}

Object.assign(QuizGame.prototype, TeamModeMixin);
module.exports = { QuizGame, normalize, cleanQuestion, MAX_PLAYERS, MAX_QUESTIONS };
