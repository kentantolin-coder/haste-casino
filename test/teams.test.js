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

// ---------------------------------------------------------------- team modes of existing games
{
  // Quiz Battle teams: the team score is the members' average, every member of the best team wins
  const { QuizGame } = require('../lib/quiz');
  const q = new QuizGame('q1', 'host');
  for (let i = 0; i < 5; i++) q.join('p' + i, 'P' + i);
  q.save({ questions: [{ type: 'choice', text: 'a?', options: ['x', 'y'], correct: [0], time: 20, points: 1 }] });
  assert.ok(q.teamPick('p0', 0) === null, 'picking is harmless while team mode is off');
  assert.strictEqual(q.setTeams({ on: true, size: 2, mode: 'pick' }), null);
  assert.strictEqual(q.teamPick('p0', 0), null); assert.strictEqual(q.teamPick('p1', 0), null);
  assert.ok(q.teamPick('p2', 0), 'a full duo is refused');
  assert.strictEqual(q.start(), null);
  assert.ok(q.setTeams({ size: 3 }), 'no team changes mid-game');
  const mine = q.teams.team('p0').members;
  assert.ok(mine.includes('p1'), 'picked teammates stay together');
  q.next(); for (let i = 0; i < 5; i++) q.answer('p' + i, { choice: i < 2 ? 0 : 1 }); q.next();
  assert.strictEqual(q.phase, 'final');
  assert.deepStrictEqual(q.result.winners.sort(), [...mine].sort());
  assert.ok(q.result.standings.every(s => s.place === (mine.includes(s.id) ? 1 : 2)));
  const v = q.viewFor('p0');
  assert.strictEqual(v.result.teams[0].members.length, mine.length); assert.ok(v.teams.on);
  const few = new QuizGame('q2', 'host'); for (let i = 0; i < 3; i++) few.join('p' + i, 'P' + i);
  few.save({ questions: [{ type: 'choice', text: 'a?', options: ['x', 'y'], correct: [0], time: 20, points: 1 }] });
  few.setTeams({ on: true }); assert.ok(few.start(), 'teams need 4 players');
  console.log('quiz teams ok');
}
{
  // Hero Dash Relay: one runner per team each leg, the team's times add up, lowest total wins
  const { RaceTable } = require('../lib/race');
  const r = new RaceTable('r1', 'p0');
  let t = 1000; r.clock = () => t;
  for (let i = 0; i < 6; i++) r.join('p' + i, 'P' + i);
  r.setTeams({ on: true, size: 3 });
  assert.strictEqual(r.start(), null);
  assert.strictEqual(r.series.rounds, 3, 'a leg per teammate');
  const ran = new Set();
  for (let leg = 1; leg <= 3; leg++) {
    if (leg > 1) { t = r.nextAt + 1; r.tick(); }
    t = r.startAt + 1; r.tick();
    const runners = Object.values(r.players).filter(p => p.racing);
    assert.strictEqual(runners.length, 2, 'one runner per team');
    runners.forEach(p => ran.add(p.id));
    const fast = runners.find(p => r.teams.of[p.id] === 0);
    fast.finish = 20000; r.order.push(fast.id);
    t += 999999; r.tick();
  }
  assert.strictEqual(ran.size, 6, 'everyone ran a leg');
  assert.ok(r.series.done && r.result.relay);
  assert.deepStrictEqual(r.result.winners.sort(), r.teams.list.find(x => x.i === 0).members.sort());
  assert.ok(r.result.teams[0].score < r.result.teams[1].score, 'lowest total first');
  const v = r.viewFor('p1');
  assert.strictEqual(v.relay.legs, 3); assert.ok(v.result.teams);
  console.log('race relay ok');
}
{
  // Party Royale Squads: a squad goes through if any member does; the last squad standing wins
  const { RoyaleGame } = require('../lib/royale');
  let t = 1e6;
  const g = new RoyaleGame('r1', 'p0'); g.clock = () => t;
  g.join('p0', 'P0'); g.addBots(7);
  g.setTeams({ on: true, size: 2 });
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.teams.list.length, 4);
  const human = g.players.p0;
  for (let i = 0; i < 40000 && g.phase !== 'final'; i++) {
    if (g.isActive(human)) g.move('p0', [human.x, human.y, 0, 0]);
    // after each knockout round no squad is split: either the whole squad is still alive or none of it
    if (g.phase === 'results' && g.round.mode !== 'arena') for (const tm of g.teams.list) {
      const alive = tm.members.filter(id => g.players[id] && g.players[id].alive && g.players[id].connected);
      assert.ok(alive.length === 0 || alive.length === tm.members.filter(id => g.players[id] && g.players[id].connected).length, 'squads go through together');
    }
    t += 100; g.tick();
  }
  assert.strictEqual(g.phase, 'final');
  const champ = g.result.teams.filter(x => x.place === 1);
  assert.strictEqual(champ.length, 1);
  assert.deepStrictEqual(g.result.winners.sort(), champ[0].members.sort());
  assert.strictEqual(g.result.standings.length, 8);
  // points mode: a squad's score is the average of its members'
  const g2 = new RoyaleGame('r2', 'p0', { win: 'points' }); g2.clock = () => t;
  g2.join('p0', 'P0'); g2.addBots(5); g2.setSettings({ modes: ['tiles'] }); g2.setTeams({ on: true, size: 3 });
  assert.strictEqual(g2.start(), null);
  for (let i = 0; i < 40000 && g2.phase !== 'final'; i++) { t += 100; g2.tick(); }
  assert.strictEqual(g2.phase, 'final');
  assert.strictEqual(g2.result.teams.length, 2);
  console.log('royale squads ok', champ[0].name);
}
{
  // Sketch Clash Teams: every team draws the same word on its own canvas; only teammates' guesses count
  const { SketchGame, PALETTE, SIZES } = require('../lib/sketch');
  let t = 1e6;
  const g = new SketchGame('s1', 'p0'); g.clock = () => t;
  for (let i = 0; i < 6; i++) g.join('p' + i, 'P' + i);
  g.setSettings({ turns: 'all' });
  g.setTeams({ on: true, size: 3 });
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'draw', 'the word is picked for everyone');
  assert.strictEqual(g.totalTurns, 3);
  const [A, B] = g.teams.list, dA = g.tdraw[A.i], dB = g.tdraw[B.i];
  assert.ok(dA && dB && A.members.includes(dA) && B.members.includes(dB));
  // each artist draws on their own team's canvas
  assert.ok(g.draw(dA, { t: 's', g: 1, c: PALETTE[0], w: SIZES[0], p: [1, 2, 3, 4] }));
  assert.strictEqual(g.opsFor(dA).length, 1); assert.strictEqual(g.opsFor(dB).length, 0);
  assert.strictEqual(g.opsFor(A.members.find(x => x !== dA)).length, 1, 'teammates see it');
  const gA = A.members.find(x => x !== dA), gB = B.members.find(x => x !== dB);
  // a wrong guess is only seen by your own team
  g.guess(gA, 'not it');
  const seen = id => g.viewFor(id).msgs.some(m => m.text === 'not it');
  assert.ok(seen(dA) && !seen(dB) && !seen(gB));
  // the views: my team's artist, the word only for artists
  assert.strictEqual(g.viewFor(gA).drawer, g.pub(dA)); assert.strictEqual(g.viewFor(gB).drawer, g.pub(dB));
  assert.ok(g.viewFor(dB).word && !g.viewFor(gB).word);
  for (const id of g.guessers().map(p => p.id)) g.guess(id, g.word);
  assert.strictEqual(g.phase, 'reveal', 'everyone guessed');
  assert.ok(g.players[dA].score > 0 && g.players[dB].score > 0, 'artists score for their team');
  for (let k = 0; k < 10 && g.phase !== 'final'; k++) { t += 200000; g.tick(); }
  assert.strictEqual(g.phase, 'final');
  assert.ok(g.result.teams.length === 2 && g.result.standings.length === 6);
  const drew = Object.values(g.players).map(p => p.drew).sort();
  assert.deepStrictEqual(drew, [1, 1, 1, 1, 1, 1], 'everyone draws once');
  console.log('sketch teams ok');
}
