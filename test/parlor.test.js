// Talk-and-vote games and Liar's Dice: each plays through to a result with a fake clock.
const assert = require('assert');
const { makeParlor, hiveKey, cleanDrawing } = require('../lib/parlor');
const { DiceGame } = require('../lib/dice');
const { Rankings } = require('../lib/rankings');

function setup(type, n) {
  const g = makeParlor(type, 'G' + type, 'p0');
  let now = 1e6; g.clock = () => now;
  const ids = Array.from({ length: n }, (_, i) => 'p' + i);
  ids.forEach((id, i) => assert.strictEqual(g.join(id, 'Player ' + i), null));
  return { g, ids, adv: ms => { now += ms; g.tick(); }, P: id => g.pub(id) };
}
const finishOK = (g, label) => {
  assert.strictEqual(g.phase, 'final', label + ' should finish');
  assert.ok(g.result.standings.length >= 2, label + ' has standings');
  assert.ok(g.result.played >= 1);
  const r = new Rankings(null).applyParty(g.type, g.result);
  assert.ok(r, label + ' result can be ranked');
};

// ---- Odd One Out
{
  const { g, ids, adv, P } = setup('oddone', 4);
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'clue');
  const v0 = g.viewFor(g.odd), v1 = g.viewFor(ids.find(i => i !== g.odd));
  assert.strictEqual(v0.word, null, 'the odd one out never sees the word');
  assert.strictEqual(v0.role, 'odd');
  assert.ok(v1.word && v1.cat, 'the others see the word');
  // nobody may say the word itself
  const notOdd = g.current() === g.odd ? null : g.current();
  if (notOdd) assert.match(g.act(notOdd, 'clue', 'my ' + g.word), /can't say/);
  let rounds = 0;
  while (g.phase !== 'final' && rounds < 50) {
    rounds++;
    while (g.phase === 'clue') assert.strictEqual(g.act(g.current(), 'clue', 'hmm'), null);
    assert.strictEqual(g.phase, 'vote');
    // everyone votes for the odd one out (who votes for someone else)
    for (const id of ids) g.act(id, 'vote', P(id === g.odd ? ids.find(x => x !== id) : g.odd));
    assert.strictEqual(g.phase, 'guess', 'a caught odd one out gets to guess');
    assert.strictEqual(g.options.length, 8);
    assert.ok(g.options.includes(g.word));
    const before = g.players[g.odd].score;
    g.act(g.odd, 'guess', g.options.indexOf(g.word));
    assert.strictEqual(g.phase, 'reveal');
    assert.strictEqual(g.players[g.odd].score - before, 250, 'guessing the word steals points');
    const rv = g.viewFor(ids[0]);
    assert.ok(rv.caught && rv.odd && rv.votes.length === 4);
    adv(11000);
  }
  finishOK(g, 'oddone');
  assert.strictEqual(g.round, 3);
  // a tie means the odd one out escapes
  g.start();
  while (g.phase === 'clue') g.act(g.current(), 'clue', 'x');
  const others = ids.filter(x => x !== g.odd);
  g.act(others[0], 'vote', P(others[1])); g.act(others[1], 'vote', P(others[0]));
  g.act(others[2], 'vote', P(others[1])); g.act(g.odd, 'vote', P(others[0]));
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.gains[g.odd], 300);
  console.log('oddone ok');
}

// ---- Draw & Pass
{
  const { g, ids, adv } = setup('telephone', 4);
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'write');
  ids.forEach((id, i) => g.act(id, 'submit', 'phrase ' + i));
  assert.strictEqual(g.phase, 'draw');
  const t = g.viewFor(ids[1]).task;
  assert.strictEqual(t.kind, 'draw');
  assert.ok(/^phrase \d$/.test(t.text) && t.text !== 'phrase 1', 'you draw someone else\'s phrase');
  const ops = [{ t: 's', c: '#111111', w: 9, p: [1, 2, 300, 400] }, { t: 'f', c: '#c0392b', x: 5, y: 5 }, { t: 's', c: 'bad', w: 9, p: [1, 2] }];
  assert.strictEqual(cleanDrawing(ops).length, 2, 'bad drawing operations are dropped');
  ids.forEach(id => g.act(id, 'submit', ops));
  assert.strictEqual(g.phase, 'guess');
  const gt = g.viewFor(ids[2]).task;
  assert.strictEqual(g.drawing(ids[2], gt.chain, gt.promptIdx).length, 2, 'the guesser can fetch the drawing');
  assert.strictEqual(g.drawing(ids[3], gt.chain, gt.promptIdx), null, 'others cannot');
  ids.forEach(id => g.act(id, 'submit', 'a guess'));
  assert.strictEqual(g.phase, 'draw');
  adv(g.settings.drawTime * 1000 + 2000); // nobody drew in time: blank drawings
  assert.strictEqual(g.phase, 'replay');
  assert.strictEqual(g.chains.every(c => c.entries.length === 4), true);
  // like an entry on screen
  const e = g.chains[0].entries[0];
  const liker = ids.find(x => x !== e.by);
  g.act(liker, 'like', { chain: 0, idx: 0 });
  g.act(liker, 'like', { chain: 0, idx: 0 });
  assert.strictEqual(g.players[e.by].score, 100, 'one like per player');
  g.act(liker, 'like', { chain: 1, idx: 0 });
  assert.strictEqual(g.chains[1].entries[0].likes.size, 0, 'cannot like what is not shown yet');
  for (let i = 0; i < 40 && g.phase === 'replay'; i++) g.act('p0', 'next');
  finishOK(g, 'telephone');
  assert.strictEqual(g.viewFor(ids[0]).chains.length, 4);
  console.log('telephone ok');
}

// ---- Fib Finder
{
  const { g, ids, adv } = setup('fib', 3);
  g.start();
  assert.strictEqual(g.phase, 'write');
  assert.match(g.act(ids[0], 'write', g.q.a.toUpperCase()), /real answer/);
  g.act(ids[0], 'write', 'zzz one');
  assert.match(g.act(ids[1], 'write', 'ZZZ One'), /already/);
  g.act(ids[1], 'write', 'zzz two');
  g.act(ids[2], 'write', 'zzz three');
  assert.strictEqual(g.phase, 'vote');
  const ch = g.choices;
  const truth = ch.findIndex(c => c.truth), fib0 = ch.findIndex(c => c.by === ids[0]);
  assert.strictEqual(g.act(ids[0], 'pick', fib0), null);
  assert.strictEqual(g.picks[ids[0]], undefined, 'cannot pick your own fib');
  g.act(ids[0], 'pick', truth); g.act(ids[1], 'pick', fib0); g.act(ids[2], 'pick', fib0);
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.gains[ids[0]], 400, 'truth + two fooled');
  assert.strictEqual(g.viewFor(ids[1]).answer, g.q.a);
  while (g.phase !== 'final') adv(60000);
  finishOK(g, 'fib');
  console.log('fib ok');
}

// ---- Caption It
{
  const { g, ids, adv } = setup('caption', 3);
  assert.ok(g.addImage('data:image/png;base64,iVBORw0KGgo=', 'img1').id);
  assert.ok(g.addImage('data:text/html;base64,AAAA', 'x').error);
  g.start();
  assert.deepStrictEqual(g.pic, { img: 'img1' }, 'the host\'s pictures come first');
  ids.forEach((id, i) => g.act(id, 'write', 'caption ' + i));
  assert.strictEqual(g.phase, 'vote');
  const c0 = g.choices.findIndex(c => c.by === ids[0]);
  g.act(ids[1], 'pick', c0); g.act(ids[2], 'pick', c0); g.act(ids[0], 'pick', g.choices.findIndex(c => c.by === ids[1]));
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.gains[ids[0]], 300, 'two votes and the top caption bonus');
  adv(12000);
  assert.ok(g.pic.scene, 'then built-in scenes');
  while (g.phase !== 'final') adv(70000);
  finishOK(g, 'caption');
  console.log('caption ok');
}

// ---- Hive Mind
{
  assert.strictEqual(hiveKey('The Pepperonis'), hiveKey('pepperoni'));
  assert.strictEqual(hiveKey('Cherries'), hiveKey('cherry'));
  const { g, ids, adv } = setup('hive', 5);
  g.start();
  g.act(ids[0], 'write', 'Pepperoni'); g.act(ids[1], 'write', 'pepperonis'); g.act(ids[2], 'write', 'peperoni');
  g.act(ids[3], 'write', 'ham'); g.act(ids[4], 'write', 'Ham ');
  assert.strictEqual(g.phase, 'reveal');
  const v = g.viewFor(ids[0]);
  assert.strictEqual(v.groups[0].n, 3, 'near spellings group together');
  assert.strictEqual(g.gains[ids[0]], 300); assert.strictEqual(g.gains[ids[3]], 100);
  g.act('p0', 'merge', { a: 0, b: 1 });
  assert.strictEqual(g.gains[ids[3]], 300, 'the host can merge answers that mean the same');
  adv(20000);
  assert.strictEqual(g.players[ids[3]].score, 300);
  while (g.phase !== 'final') adv(30000);
  finishOK(g, 'hive');
  console.log('hive ok');
}

// ---- Who Said That?
{
  const { g, ids, adv, P } = setup('whosaid', 3);
  g.settings.perPlayer = 2;
  g.start();
  assert.strictEqual(g.phase, 'answer');
  assert.strictEqual(g.viewFor(ids[0]).asks.length, 2);
  ids.forEach(id => g.act(id, 'answers', ['answer of ' + id, '']));
  assert.strictEqual(g.phase, 'guess');
  assert.strictEqual(g.items.length, 3, 'blank answers are skipped');
  const it = g.items[0], vw = g.viewFor(it.by);
  assert.strictEqual(vw.item.mine, true);
  assert.strictEqual(vw.item.by, undefined, 'the author is secret until the reveal');
  const gs0 = ids.find(x => x !== it.by);
  g.act(gs0, 'guess', g.pub(it.by));
  const vg = g.viewFor(gs0);
  assert.strictEqual(vg.guessedN, 1);
  assert.strictEqual(vg.guessed, undefined, 'no list of who has guessed (it would give the author away)');
  delete g.guesses[gs0];
  const gs = ids.filter(x => x !== it.by);
  g.act(gs[0], 'guess', P(it.by)); g.act(gs[1], 'guess', P(gs[0]));
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.gains[gs[0]], 100); assert.strictEqual(g.gains[it.by], 50);
  while (g.phase !== 'final') adv(25000);
  finishOK(g, 'whosaid');
  console.log('whosaid ok');
}

// ---- Liar's Dice
{
  const g = new DiceGame('D1', 'h', {});
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host'); g.join('a', 'Amy');
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'bid');
  assert.strictEqual(g.players.h.dice.length, 5);
  const v = g.viewFor('h');
  assert.strictEqual(v.seats.find(s => s.id === g.pub('a')).dice, null, "other players' dice are hidden");
  const t = g.turn, o = t === 'h' ? 'a' : 'h';
  assert.match(g.act(t, 'bid', { n: 2, f: 1 }), /wild/);
  assert.strictEqual(g.act(t, 'bid', { n: 2, f: 3 }), null);
  assert.match(g.act(o, 'bid', { n: 2, f: 2 }), /Raise/);
  // force a known table and call
  g.players.h.dice = [3, 3, 1, 5, 6]; g.players.a.dice = [2, 2, 2, 4, 4];
  g.act(o, 'liar');
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.last.have, 3, 'ones count as wild');
  assert.strictEqual(g.last.loser, o, 'a wrong liar call costs the caller');
  assert.strictEqual(g.players[o].count, 4);
  assert.ok(g.viewFor('h').seats.every(s => Array.isArray(s.dice)), 'dice are shown at the reveal');
  now += 8000; g.tick();
  assert.strictEqual(g.turn, o, 'the loser starts the next round');
  // the rest plays itself: time runs out and the turn plays automatically
  for (let i = 0; i < 2000 && g.phase !== 'final'; i++) { now += 31000; g.tick(); }
  assert.strictEqual(g.phase, 'final');
  assert.strictEqual(g.result.standings.length, 2);
  assert.strictEqual(g.result.standings[0].place, 1);
  console.log('dice ok');
}
// Liar's Dice with bots: bots finish the game and never reach the Hall of Fame
{
  const g = new DiceGame('D2', 'h', {});
  let now = 1e6; g.clock = () => now;
  g.join('h', 'Host');
  assert.match(g.start(), /at least 2/);
  g.addBots(4);
  assert.strictEqual(g.seated().length, 5);
  for (const skill of ['easy', 'hard']) {
    g.setBotSkill(skill);
    assert.strictEqual(g.start(), null);
    for (let i = 0; i < 5000 && g.phase !== 'final'; i++) { now += 3000; g.tick(); }
    assert.strictEqual(g.phase, 'final', 'a bot game finishes');
    const rr = g.rankedResult();
    assert.strictEqual(rr.standings.length, 1);
    assert.ok(rr.standings.every(s => !s.id.startsWith('bot:')));
  }
  // spot on: exact count wins a die back
  g.removeBots(); g.join('b', 'Bea'); g.start();
  const t = g.turn, o = g.nextAlive(t);
  g.players[t].dice = [4, 4, 1, 2, 3]; g.players[o].dice = [4, 5, 6, 6, 6]; g.players[o].count = 4; g.players[o].dice.pop();
  g.act(t, 'bid', { n: 4, f: 4 });
  g.act(o, 'spot');
  assert.strictEqual(g.last.have, 4);
  assert.strictEqual(g.players[t].count, 4, 'the bidder loses a die');
  assert.strictEqual(g.players[o].count, 5, 'the caller wins one back');
  console.log('dice bots ok');
}
