// Bots: every game that offers them plays through to a result with one person and a room of bots,
// and the Hall of Fame never sees a bot.
const assert = require('assert');
const { makeParlor, MODES } = require('../lib/parlor');
require('../lib/teamgames');
require('../lib/bot-brains');
const { QuizGame } = require('../lib/quiz');
const { BingoGame } = require('../lib/bingo');
const { SketchGame, PALETTE, SIZES } = require('../lib/sketch');
const { RaceTable } = require('../lib/race');

const noBots = (g, label) => {
  const r = g.rankedResult();
  assert.ok(r.standings.every(s => !String(s.id).startsWith('bot:') && !(g.players[s.id] && g.players[s.id].bot)), label + ': no bots in the ranked result');
  assert.ok(r.winners.every(id => !(g.players[id] && g.players[id].bot)), label + ': no bot winners ranked');
};
// runs the fake clock until the game ends
const play = (g, clock, label, maxMs = 3 * 3600e3, step = 200, end = 'final') => {
  for (let t = 0; t < maxMs && g.phase !== end; t += step) { clock.now += step; g.tick(); }
  assert.strictEqual(g.phase, end, label + ' should finish');
};

// ---- the talk-and-vote and team games: one person who never acts, and bots who carry the game
for (const type of Object.keys(MODES)) {
  const g = makeParlor(type, 'G' + type, 'p0');
  const clock = { now: 1e6 }; g.clock = () => clock.now;
  g.join('p0', 'Host');
  if (type === 'telephone') { assert.match(g.addBots(3), /can't play/); continue; }
  assert.strictEqual(g.addBots(5), null, type + ' adds bots');
  assert.strictEqual(g.botsInfo().n, 5);
  assert.strictEqual(g.start(), null, type + ' starts with bots');
  assert.ok(g.addBots(1), 'no bots added mid-game');
  play(g, clock, type);
  const acted = g.result.standings.filter(s => g.players[s.id] && g.players[s.id].bot && s.score > 0).length;
  assert.ok(acted >= 1 || type === 'oddone', type + ': bots scored (' + acted + ')');
  noBots(g, type);
  assert.strictEqual(g.removeBots(), null);
  assert.strictEqual(g.botsInfo().n, 0);
}
console.log('parlor and team game bots ok');

// ---- Quiz Battle: bots answer (the host isn't a player here)
{
  const q = new QuizGame('q', 'host'); const clock = { now: 1e6 }; q.clock = () => clock.now;
  q.save({ questions: Array.from({ length: 4 }, (_, i) => ({ type: 'mc', text: 'Q' + i, options: ['a', 'b', 'c', 'd'], correct: [i % 4] })), auto: true });
  q.join('p0', 'Me');
  assert.strictEqual(q.addBots(6), null);
  q.setBotSkill('hard');
  assert.strictEqual(q.start(), null);
  play(q, clock, 'quiz');
  const botPts = q.result.standings.filter(s => s.id !== 'p0' && s.score > 0);
  assert.ok(botPts.length >= 3, 'hard bots get answers right');
  noBots(q, 'quiz');
  console.log('quiz bots ok');
}

// ---- Bingo Hall: a bot completes the pattern and claims
{
  const g = new BingoGame('b', 'p0'); const clock = { now: 1e6 }; g.clock = () => clock.now;
  g.join('p0', 'Me'); g.addBots(8);
  assert.strictEqual(g.start(), null);
  play(g, clock, 'bingo');
  assert.ok(g.result.winners.some(id => g.players[id] && g.players[id].bot), 'a bot won bingo');
  noBots(g, 'bingo');
  console.log('bingo bots ok');
}

// ---- Hero Dash: bots run and finish
{
  const r = new RaceTable('r', 'p0'); const clock = { now: 1e6 }; r.clock = () => clock.now;
  r.join('p0', 'Me'); r.addBots(5);
  assert.strictEqual(r.start(), null);
  for (let t = 0; t < 3600e3 && !r.result; t += 100) { clock.now += 100; r.tick(); }
  assert.ok(r.result, 'the race series finishes');
  const fin = r.result.standings.filter(s => s.id !== 'p0' && (s.time != null || s.points > 0));
  assert.ok(fin.length >= 3, 'bots finish the race');
  noBots(r, 'race');
  console.log('race bots ok');
}

// ---- Sketch Clash: bots guess but never draw, so a person must play
{
  const solo = new SketchGame('s0', 'p0'); solo.addBots(3);
  assert.match(solo.start(), /Bots can't draw/);
  const g = new SketchGame('s', 'p0'); const clock = { now: 1e6 }; g.clock = () => clock.now;
  g.join('p0', 'Me'); g.addBots(5);
  assert.strictEqual(g.start(), null);
  let guessed = 0;
  for (let t = 0; t < 3 * 3600e3 && g.phase !== 'final'; t += 200) {
    if (g.phase === 'choose' && g.drawer === 'p0') g.choose && g.choose('p0', 0);
    if (g.phase === 'draw' && g.opsFor('p0').length === 0) g.draw('p0', { t: 's', g: 1, c: PALETTE[0], w: SIZES[0], p: [10, 10, 50, 50] });
    assert.ok(!g.drawer || !g.players[g.drawer] || !g.players[g.drawer].bot, 'a bot never draws');
    clock.now += 200; g.tick();
  }
  assert.strictEqual(g.phase, 'final');
  guessed = g.result.standings.filter(s => s.id !== 'p0' && s.score > 0).length;
  assert.ok(guessed >= 1, 'bots guess the word');
  noBots(g, 'sketch');
  console.log('sketch bots ok');
}
