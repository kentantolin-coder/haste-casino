// Teams, and the four team games: each plays through to a result with a fake clock.
const assert = require('assert');
const { Teams } = require('../lib/teams');
const { makeParlor } = require('../lib/parlor');
const { makePuzzle } = require('../lib/teamgames');
const { Rankings } = require('../lib/rankings');

// ---- forming teams
{
  const ids = n => Array.from({ length: n }, (_, i) => 'p' + i);
  for (const size of [2, 3, 4]) for (let n = 4; n <= 30; n++) {
    const t = new Teams({ on: true, size });
    const list = t.form(ids(n));
    assert.strictEqual(list.reduce((s, x) => s + x.members.length, 0), n, 'everyone is in a team');
    assert.ok(list.length >= 2, 'at least two teams');
    assert.ok(list.every(x => x.members.length >= 2), `no team of one (${n} players, size ${size})`);
    assert.ok(list.every(x => x.members.length <= size + 2), 'teams stay close to the size');
    assert.ok(list.length <= 15);
  }
  // picking teams
  const t = new Teams({ on: true, size: 2 });
  t.settings({ mode: 'pick' });
  assert.strictEqual(t.pick('a', 0, 6), null); assert.strictEqual(t.pick('b', 0, 6), null);
  assert.match(t.pick('c', 0, 6), /full/);
  t.pick('c', 1, 6);
  assert.strictEqual(t.rename('a', 'Bisaya Boys'), null);
  const list = t.form(['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepStrictEqual([...list.find(x => x.i === 0).members].sort(), ['a', 'b'], 'picks are kept');
  assert.strictEqual(list.find(x => x.i === 0).name, 'Bisaya Boys');
  assert.ok(t.mates('c').includes('c'));
  console.log('teams ok');
}

function setup(type, n, size = 2) {
  const g = makeParlor(type, 'G' + type, 'p0');
  let now = 1e6; g.clock = () => now;
  const ids = Array.from({ length: n }, (_, i) => 'p' + i);
  ids.forEach((id, i) => g.join(id, 'Player ' + i));
  g.setSettings({ teamSize: size });
  return { g, ids, adv: ms => { now += ms; g.tick(); } };
}
const finishOK = (g, label) => {
  assert.strictEqual(g.phase, 'final', label + ' finishes');
  assert.ok(g.result.teams.length >= 2, label + ' has team results');
  const st = g.result.standings;
  assert.strictEqual(st.length, Object.keys(g.players).length, 'one row per player');
  // teammates share a place
  for (const t of g.result.teams) assert.ok(t.members.every(m => st.find(s => s.id === m).place === t.place));
  assert.ok(new Rankings(null).applyParty(g.type, g.result));
};

// ---- Clue Link
{
  const { g, ids, adv } = setup('cluelink', 6);
  assert.match(makeParlor('cluelink', 'x', 'a').start() || '', /at least 4/);
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.teams.list.length, 3);
  while (g.phase !== 'final') {
    for (const t of g.teams.list) {
      const giver = g.giver[t.i], guesser = t.members.find(m => m !== giver);
      assert.strictEqual(g.viewFor(guesser).word, null, 'guessers do not see the word');
      assert.strictEqual(g.viewFor(giver).word, g.word);
      assert.match(g.act(giver, 'clue', g.word + 'ish'), /too close/);
      assert.match(g.act(giver, 'clue', 'two words'), /One word/);
      g.act(giver, 'clue', 'hint' + 'xyz'[t.i % 3]);
      assert.strictEqual(g.viewFor(ids.find(x => !t.members.includes(x))).feed.some(f => f.text === 'hint' + 'xyz'[t.i % 3]), false, 'other teams cannot see your clues');
      g.act(guesser, 'guess', 'nope');
      g.act(guesser, 'guess', g.word.toUpperCase());
    }
    assert.strictEqual(g.phase, 'reveal');
    assert.ok(Object.values(g.tgains).every(n => n >= 60));
    adv(10000);
  }
  finishOK(g, 'cluelink');
  assert.strictEqual(g.round, 6);
  console.log('cluelink ok');
}

// ---- Twin Minds
{
  const { g, ids, adv } = setup('twinminds', 6, 3);
  g.start();
  const [a, b] = g.teams.list;
  a.members.forEach(m => g.act(m, 'write', 'Pizza'));
  b.members.forEach((m, k) => g.act(m, 'write', k ? 'pizzas' : 'cake'));
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.tgains[a.i], 450, 'all three match: 300 + 150');
  assert.strictEqual(g.tgains[b.i], 200, 'two match');
  while (g.phase !== 'final') adv(30000);
  finishOK(g, 'twinminds');
  console.log('twinminds ok');
}

// ---- Split Clues
{
  for (const n of [2, 3, 4]) {
    const p = makePuzzle(n);
    assert.ok(p && p.code.length === 4 && p.hands.length === n && p.hands.every(h => h.length));
  }
  const { g, ids, adv } = setup('splitclues', 4);
  g.start();
  const [a, b] = g.teams.list;
  const [m1, m2] = a.members;
  const h1 = g.viewFor(m1).hand, h2 = g.viewFor(m2).hand;
  assert.ok(h1.length && h2.length && !h1.some(c => h2.includes(c)), 'teammates hold different clues');
  assert.strictEqual(g.viewFor(m1).code, undefined, 'the code is secret');
  g.act(m1, 'say', 'I have two clues');
  assert.ok(g.viewFor(m2).feed.some(f => f.text === 'I have two clues'), 'team chat');
  assert.ok(!g.viewFor(b.members[0]).feed.length, 'other teams cannot read it');
  const wrong = g.puz[a.i].code === '0000' ? '1111' : '0000';
  g.act(m1, 'code', wrong);
  assert.match(g.act(m2, 'code', g.puz[a.i].code), /Wait/);
  adv(3100);
  g.act(m2, 'code', g.puz[a.i].code);
  assert.strictEqual(g.tgains[a.i], 280, 'first, minus one wrong try');
  g.act(b.members[0], 'code', g.puz[b.i].code);
  assert.strictEqual(g.phase, 'reveal');
  while (g.phase !== 'final') adv(200000);
  finishOK(g, 'splitclues');
  console.log('splitclues ok');
}

// ---- Team Trivia Race
{
  const { g, ids, adv } = setup('triviarace', 8, 4);
  g.setSettings({ length: 'short' });
  g.start();
  assert.strictEqual(g.teams.list.length, 2);
  const [a, b] = g.teams.list;
  let qs = 0;
  while (g.phase !== 'final') {
    qs++;
    assert.strictEqual(g.viewFor(ids[0]).q.answer, null, 'the answer is hidden while asking');
    for (const m of a.members) g.act(m, 'answer', g.q.answer);
    b.members.forEach((m, k) => g.act(m, 'answer', k < 2 ? g.q.answer : (g.q.answer + 1) % 4));
    assert.strictEqual(g.phase, 'show');
    assert.strictEqual(g.moved[a.i], 15); assert.strictEqual(g.moved[b.i], 6);
    adv(6000);
  }
  assert.strictEqual(qs, 4, 'a perfect team crosses 60 in 4 questions');
  finishOK(g, 'triviarace');
  assert.ok(g.result.winners.every(w => a.members.includes(w)));
  console.log('triviarace ok');
}
