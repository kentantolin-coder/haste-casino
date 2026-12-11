// What bots do in each game (see lib/botkit.js). A brain is called every tick for every bot and acts through
// the game's own actions, the same ones a player's browser sends. It only uses what that player could see,
// except where noted: a bot "recognises" a drawing or "knows" a trivia answer by chance, weighted by its skill.
const { installBots, rnd, pickOne, chance, FILLER, CAPTIONS, ANSWERS } = require('./botkit');
const { CLASSES } = require('./parlor');
const TG = require('./teamgames');
const C = require('./parlor-content');
const { QuizGame } = require('./quiz');
const { RaceTable, PHYS } = require('./race');
const { BingoGame, need } = require('./bingo');
const { SketchGame, norm, SIZES } = require('./sketch');
const D = require('./doodles');

// ---------------------------------------------------------------- talk-and-vote games
const others = (g, b) => g.active().filter(id => id !== b.id);
const PARLOR = {
  oddone(g, b) {
    const me = b.id, words = C.ODD_CATEGORIES[g.cat] || FILLER;
    if (g.phase === 'clue' && g.current() === me) {
      // a word from the same category: a fair clue for the word, and the odd one out's best bluff
      return g.botOnce(b, `c${g.round}:${g.turnIdx}`, [2500, 7000], () => {
        const pool = words.filter(w => norm(w) !== norm(g.word) && !g.clues.some(c => norm(c.text) === norm(w)));
        g.act(me, 'clue', pickOne(pool.length ? pool : FILLER));
        return true;
      });
    }
    if (g.phase === 'vote' && g.roster.includes(me)) {
      return g.botOnce(b, `v${g.round}`, [4000, 14000], () => {
        const list = others(g, b);
        const t = me !== g.odd && chance(0.15 + b.bot.skill * 0.45) ? g.odd : pickOne(list);
        if (t) g.act(me, 'vote', g.pub(t));
        return true;
      });
    }
    if (g.phase === 'guess' && me === g.odd && g.options.length) {
      return g.botOnce(b, `g${g.round}`, [3000, 8000], () => {
        const right = g.options.indexOf(g.word);
        g.act(me, 'guess', chance(0.2 + b.bot.skill * 0.4) && right >= 0 ? right : Math.floor(Math.random() * g.options.length));
        return true;
      });
    }
    return false;
  },
  fib(g, b) { return writeVote(g, b, () => pickOne(C.FIB_QUESTIONS.filter(q => q !== g.q)).a, c => c.truth); },
  caption(g, b) { return writeVote(g, b, () => pickOne(CAPTIONS), () => false); },
  hive(g, b) {
    if (g.phase !== 'write' || !g.roster.includes(b.id) || g.subs[b.id] != null) return false;
    return g.botOnce(b, `w${g.round}`, [4000, 16000], () => {
      const subs = Object.entries(g.subs).filter(([id]) => !g.players[id]?.bot).map(([, t]) => t);
      g.act(b.id, 'write', subs.length && chance(0.25 + b.bot.skill * 0.5) ? mostCommon(subs) : pickOne(FILLER));
      return true;
    });
  },
  whosaid(g, b) {
    if (g.phase === 'answer' && g.asks && g.asks[b.id] && !g.answers[b.id]) {
      return g.botOnce(b, `a${g.gameNo}`, [8000, 25000], () => { g.act(b.id, 'answers', g.asks[b.id].map(() => pickOne(ANSWERS))); return true; });
    }
    const it = g.items && g.items[g.idx];
    if (g.phase === 'guess' && it && it.by !== b.id && g.roster.includes(b.id)) {
      return g.botOnce(b, `g${g.idx}`, [3000, 12000], () => {
        const t = chance(0.1 + b.bot.skill * 0.3) ? it.by : pickOne(others(g, b));
        if (t) g.act(b.id, 'guess', g.pub(t));
        return true;
      });
    }
    return false;
  },

  // ---- team games
  cluelink(g, b) {
    if (g.phase !== 'play') return false;
    const t = g.teams.team(b.id);
    if (!t || g.solved[t.i]) return false;
    const feed = g.feed[t.i], clues = feed.filter(f => f.kind === 'clue').length;
    if (g.giver[t.i] === b.id) {
      // a bot can't make word associations, so it gives spelling hints: length, first letter, last letter…
      const w = norm(g.word);
      const hints = [`${w.length}-letters`, `starts-with-${w[0]}`, `ends-with-${w[w.length - 1]}`, `second-letter-${w[1]}`, `third-letter-${w[2]}`, `vowels-${(w.match(/[aeiou]/g) || []).length}`];
      if (clues >= hints.length) return false;
      return g.botOnce(b, `c${g.round}:${clues}`, [3500, 7000], () => { g.act(b.id, 'clue', hints[clues]); return true; });
    }
    if (!clues) return false;
    return g.botOnce(b, `g${g.round}:${clues}:${feed.length}`, [3000, 9000], () => {
      const p = Math.min(0.85, clues * 0.12 * (0.5 + b.bot.skill));
      g.act(b.id, 'guess', chance(p) ? g.word : pickOne(TG.LINK_WORDS));
      return true;
    });
  },
  twinminds(g, b) {
    if (g.phase !== 'write' || g.subs[b.id] != null || g.teams.of[b.id] == null) return false;
    return g.botOnce(b, `w${g.round}`, [4000, 15000], () => {
      const mates = g.teams.mates(b.id).filter(id => id !== b.id && g.subs[id] != null).map(id => g.subs[id]);
      g.act(b.id, 'write', mates.length && chance(0.3 + b.bot.skill * 0.55) ? pickOne(mates) : pickOne(FILLER));
      return true;
    });
  },
  splitclues(g, b) {
    if (g.phase !== 'play') return false;
    const t = g.teams.team(b.id);
    if (!t || g.solved[t.i]) return false;
    const pz = g.puz[t.i], hand = pz.hand[b.id] || [], feed = g.feed[t.i];
    const said = feed.filter(f => f.kind === 'say' && f.by === b.id).length;
    // share my clues one at a time
    if (said < hand.length) return g.botOnce(b, `s${g.round}:${said}`, [3000, 7000], () => { g.act(b.id, 'say', hand[said]); return true; });
    // once every clue of the team is in the chat, work it out
    const all = Object.values(pz.hand).flat(), told = new Set(feed.filter(f => f.kind === 'say').map(f => f.text));
    if (!all.every(c => [...told].some(x => x.includes(c)))) return false;
    if (g.clock() < (g.lock[t.i] || 0)) return false;
    return g.botOnce(b, `o${g.round}:${pz.wrong}`, [9000, 30000], () => {
      g.act(b.id, 'code', chance(0.55 + b.bot.skill * 0.4) ? pz.code : String(Math.floor(Math.random() * 10000)).padStart(4, '0'));
      return true;
    });
  },
  triviarace(g, b) {
    if (g.phase !== 'ask' || !g.q || g.answers[b.id] || g.teams.of[b.id] == null) return false;
    return g.botOnce(b, `a${g.round}`, [2000, 11000], () => {
      const right = g.q.answer, wrong = [0, 1, 2, 3].filter(i => i !== right && g.q.options[i] != null);
      g.act(b.id, 'answer', chance(0.3 + b.bot.skill * 0.6) ? right : pickOne(wrong));
      return true;
    });
  },
};
function writeVote(g, b, write, isTruth) {
  if (!g.roster.includes(b.id)) return false;
  if (g.phase === 'write' && g.subs[b.id] == null) {
    return g.botOnce(b, `w${g.round}`, [6000, 22000], () => { if (g.act(b.id, 'write', write())) g.act(b.id, 'write', pickOne(FILLER)); return true; });
  }
  if (g.phase === 'vote' && g.picks[b.id] == null) {
    return g.botOnce(b, `v${g.round}`, [3000, 12000], () => {
      const opts = g.choices.map((c, i) => ({ c, i })).filter(x => x.c.by !== b.id);
      if (!opts.length) return false;
      const truth = opts.find(x => isTruth(x.c));
      g.act(b.id, 'pick', truth && chance(0.15 + b.bot.skill * 0.5) ? truth.i : pickOne(opts).i);
      return true;
    });
  }
  return false;
}
function mostCommon(list) {
  const n = {};
  for (const t of list) n[norm(t)] = (n[norm(t)] || 0) + 1;
  const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
  return list.find(t => norm(t) === best);
}
for (const [type, Cls] of Object.entries(CLASSES)) {
  installBots(Cls, function (b) { const f = PARLOR[this.type]; return f ? f(this, b) : false; });
}
// Draw & Pass: bots write a phrase, sketch it from a library of stick doodles, and guess drawings.
// A bot knows which doodles another bot drew; a person's drawing it guesses from the phrase it came from,
// garbled a little, the way telephone goes.
const DOODLED = new WeakMap(); // drawing ops -> the doodles in it
function garble(text) {
  const t = String(text || '').trim();
  const words = t.split(/\s+/);
  const nouns = Object.values(D.WORDS).flat().filter(w => !w.includes(' '));
  const i = words.findIndex((w, k) => k > 0 && w.length > 3 && chance(0.5));
  if (i > 0) words[i] = pickOne(nouns);
  return words.join(' ');
}
PARLOR.telephone = (g, b) => {
  const me = b.id;
  if (!g.roster.includes(me) || !['write', 'draw', 'guess', 'replay'].includes(g.phase)) return false;
  if (g.phase === 'replay') {
    const e = g.chains[g.rp.chain] && g.chains[g.rp.chain].entries[g.rp.idx];
    return g.botOnce(b, `r${g.rp.chain}:${g.rp.idx}`, [1500, 6000], () => {
      if (e && e.by !== me && chance(0.3)) g.act(me, 'like', { chain: g.rp.chain, idx: g.rp.idx });
      return true;
    });
  }
  if (g.subs[me] != null) return false;
  const delay = g.phase === 'draw' ? [6000, 20000] : [4000, 14000];
  return g.botOnce(b, `s${g.step}`, delay, () => {
    if (g.phase === 'write') g.act(me, 'submit', g.ideas[me]);
    else if (g.phase === 'draw') {
      const pr = g.prompt(me), names = D.doodlesFor(pr && pr.text);
      const c = g.chainFor(me), step = g.step;
      g.act(me, 'submit', D.drawOps(names, SIZES));
      // if this was the last drawing in, the step has already closed and it sits in the chain
      const ops = (g.subs && g.subs[me]) || (g.chains[c].entries[step] || {}).ops;
      if (ops) DOODLED.set(ops, names);
    } else {
      const pr = g.prompt(me), names = pr && DOODLED.get(pr.ops);
      const before = g.chains[g.chainFor(me)].entries[g.step - 2];
      const guess = names ? D.guessFor(names) : before && before.text ? (chance(0.35 + b.bot.skill * 0.4) ? before.text : garble(before.text)) : D.guessFor(D.doodlesFor(''));
      g.act(me, 'submit', guess);
    }
    return true;
  });
};

// ---------------------------------------------------------------- Quiz Battle
installBots(QuizGame, function (b) {
  if (this.phase !== 'question' || this.answers[b.id]) return false;
  const q = this.questions[this.qi];
  return this.botOnce(b, `q${this.qi}:${this.round}`, [1500, Math.max(2500, q.time * 700)], () => {
    const ok = chance(0.3 + b.bot.skill * 0.6);
    if (q.type === 'type') this.answer(b.id, { text: ok ? q.accept[0] : pickOne(FILLER) });
    else {
      const valid = q.options.map((o, i) => (o ? i : -1)).filter(i => i >= 0);
      const wrong = valid.filter(i => !q.correct.includes(i));
      this.answer(b.id, { choice: ok || !wrong.length ? pickOne(q.correct) : pickOne(wrong) });
    }
    return true;
  });
});

// ---------------------------------------------------------------- Bingo Hall
installBots(BingoGame, function (b) {
  if (this.phase !== 'playing' || !b.playing || b.claimed || !this.series) return false;
  if (need(b.card, new Set(this.called), this.series.patternNow) > 0) return false;
  // slower bots sometimes miss a ball or two before shouting
  return this.botOnce(b, `b${this.game}`, [600, 5000], () => !this.claim(b.id));
});

// ---------------------------------------------------------------- Sketch Clash
// Bots never draw (the artist queue skips them); they "recognise" the drawing at a moment set by their skill.
installBots(SketchGame, function (b) {
  if (this.phase !== 'draw' || this.isDrawer(b.id) || this.guessed.includes(b.id)) return false;
  if (this.teamPlay && (this.teams.of[b.id] == null || !this.tdraw[this.teams.of[b.id]])) return false;
  const m = b.bot, turn = `${this.gameNo}:${this.turn}`;
  if (m.turn !== turn) { m.turn = turn; m.knowAt = rnd(0.2, 0.95) * (1.25 - m.skill * 0.6); m.nextWrong = this.clock() + rnd(4000, 12000); }
  const frac = (this.clock() - this.drawStart) / (this.deadline - this.drawStart);
  const drawn = this.opsFor(b.id).length > 0; // nothing to guess from on a blank canvas
  if (frac >= m.knowAt && drawn) { this.guess(b.id, this.word); return true; }
  if (drawn && this.clock() > m.nextWrong) {
    m.nextWrong = this.clock() + rnd(6000, 15000);
    const g = pickOne(this.wordList());
    if (norm(g) !== norm(this.word)) { this.guess(b.id, g); return true; }
  }
  return false;
});

// ---------------------------------------------------------------- Hero Dash
// A bot runner moves on the server at a speed set by its skill, now and then stumbling, and reports its
// position like a browser does.
installBots(RaceTable, function (b) {
  if (this.phase !== 'race' || !b.racing || b.finish !== null) return false;
  const now = this.clock(), m = b.bot;
  if (m.race !== this.raceNo) { m.race = this.raceNo; m.last = this.startAt; m.x = 0; m.stunUntil = 0; m.pace = PHYS.base + (PHYS.max - PHYS.base) * (0.45 + m.skill * 0.5) * rnd(0.92, 1.06); }
  const dt = Math.max(0, now - m.last) / 1000;
  m.last = now;
  if (now > m.stunUntil && chance(dt * (0.25 - m.skill * 0.18))) m.stunUntil = now + PHYS.stumbleMs;
  if (now > m.stunUntil) m.x += m.pace * rnd(0.9, 1.1) * dt;
  const jumping = Math.sin(now / 260 + m.pace) > 0.85;
  const r = this.report(b.id, { x: m.x, y: jumping ? 60 : 0, f: jumping ? 1 : 0 });
  return r === 'finished';
});

module.exports = {};
