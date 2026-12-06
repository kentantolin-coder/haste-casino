const assert = require('assert');
const { QuizGame, normalize, MAX_PLAYERS } = require('../lib/quiz');
const { Rankings } = require('../lib/rankings');

let t = 1e6;
const make = () => { const g = new QuizGame('q1', 'host', { title: 'Test' }); g.clock = () => t; return g; };
const advance = (g, ms) => { t += ms; g.tick(); };

// normalisation
assert.strictEqual(normalize('  Mt. Éverest! '), 'mt everest');
assert.strictEqual(normalize('MANILA'), normalize('manila'));

{ // validation and start conditions
  const g = make();
  assert.match(g.start(), /at least one question/);
  g.save({ questions: [{ type: 'mc', text: 'Q?', options: ['a', 'b', '', ''], correct: [] }] });
  assert.match(g.start(), /tick the correct/);
  g.save({ questions: [{ type: 'mc', text: 'Q?', options: ['a', 'b', '', ''], correct: [2] }] });
  assert.match(g.start(), /correct answer is empty/);
  g.save({ questions: [{ type: 'type', text: 'Capital?', accept: [] }] });
  assert.match(g.start(), /accepted answer/);
  g.save({ questions: [{ type: 'mc', text: 'Q?', image: 'nope-missing', options: ['a', 'b'], correct: [0] }] });
  assert.match(g.start(), /picture is missing/);
  g.save({ questions: [{ type: 'tf', text: 'Sky is blue', correct: [0] }] });
  assert.match(g.start(), /at least one player/);
  console.log('quiz validation ok');
}

{ // player cap, unique names, kick
  const g = make();
  for (let i = 0; i < MAX_PLAYERS; i++) assert.strictEqual(g.join('p' + i, 'Sam'), null);
  assert.match(g.join('extra', 'Late'), /full/);
  assert.strictEqual(g.join('p3', 'Sam'), null); // rejoin is fine
  const names = new Set(Object.values(g.players).map(p => p.name));
  assert.strictEqual(names.size, MAX_PLAYERS);
  assert.strictEqual(g.join('host', 'Boss'), null);
  assert.ok(!g.players.host, 'host is not a player');
  assert.strictEqual(g.kick('p0'), 'No such player', 'private ids do not work for kick');
  assert.strictEqual(g.kick(g.pub('p0')), null);
  assert.match(g.join('p0', 'Sam'), /removed/);
  console.log('quiz players ok');
}

{ // full game flow and scoring
  const g = make();
  g.save({ questions: [
    { type: 'mc', text: 'Pick B', options: ['a', 'b', 'c', 'd'], correct: [1], time: 20, points: 1 },
    { type: 'type', text: 'Capital of PH?', accept: ['Manila'], time: 10, points: 2 },
    { type: 'tf', text: 'True?', correct: [0], time: 10, points: 0 },
  ] });
  g.join('a', 'Ann'); g.join('b', 'Ben'); g.join('c', 'Cal');
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.phase, 'intro');
  let v = g.viewFor('a');
  assert.ok(!v.question.options, 'options hidden during intro');
  assert.ok(!v.reveal);
  advance(g, 3600);
  assert.strictEqual(g.phase, 'question');
  v = g.viewFor('host');
  assert.ok(!v.reveal && !JSON.stringify(v).includes('"correct":[1]'), 'answer hidden while asking');
  g.answer('a', { choice: 1 });          // instant, right
  t += 10000; g.answer('b', { choice: 1 }); // halfway, right
  assert.strictEqual(g.answer('b', { choice: 2 }), 'Already answered');
  g.answer('c', { choice: 0 });          // wrong -> everyone answered -> reveal
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.players.a.score, 1000);
  assert.strictEqual(g.players.b.score, 750);
  assert.strictEqual(g.players.c.score, 0);
  v = g.viewFor('c');
  assert.deepStrictEqual(v.reveal.counts, [1, 2, 0, 0]);
  assert.strictEqual(v.me.answer.correct, false);
  g.next(); assert.strictEqual(g.phase, 'board');
  assert.strictEqual(g.viewFor('a').board[0].name, 'Ann');
  g.next(); assert.strictEqual(g.phase, 'intro');
  advance(g, 3600);
  // typed, double points; Cal disconnects and does not block the reveal
  g.players.c.connected = false;
  g.answer('a', { text: '  manila ' });
  g.answer('b', { text: 'Cebu' });
  g.tick();
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.players.a.streak, 2);
  assert.strictEqual(g.answers.a.points, 2000 + 100); // instant x2 + streak bonus
  assert.strictEqual(g.players.b.streak, 0);
  v = g.viewFor('host');
  assert.ok(v.reveal.typed.length === 2 && v.reveal.accept[0] === 'Manila');
  g.next(); g.next(); advance(g, 3600);
  // nobody answers: time runs out
  g.players.c.connected = true;
  advance(g, 10001);
  assert.strictEqual(g.phase, 'reveal');
  assert.strictEqual(g.players.a.streak, 0);
  g.next();
  assert.strictEqual(g.phase, 'final');
  v = g.viewFor('b');
  assert.strictEqual(v.board.length, 3);
  assert.strictEqual(v.board[0].id, g.pub('a'));
  assert.deepStrictEqual(v.result.winners, [g.pub('a')]);
  assert.strictEqual(v.result.standings[0].place, 1);
  assert.ok(!JSON.stringify(v).match(/"(a|b|c)"/), 'no private ids in the view');
  assert.ok(v.result.awards.some(x => x.key === 'sharp'));
  assert.ok(v.me.rank === 2);
  // play again resets scores
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.players.a.score, 0);
  console.log('quiz flow ok');
}

{ // auto-advance
  const g = make();
  g.save({ auto: true, questions: [{ type: 'tf', text: 'a', correct: [1] }, { type: 'tf', text: 'b', correct: [0] }] });
  g.join('a', 'Ann');
  g.start(); advance(g, 3600); g.answer('a', { choice: 1 });
  assert.strictEqual(g.phase, 'reveal');
  advance(g, 6100); assert.strictEqual(g.phase, 'board');
  advance(g, 6100); assert.strictEqual(g.phase, 'intro');
  console.log('quiz auto-advance ok');
}

{ // pictures
  const g = make();
  const png = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64');
  assert.ok(g.addImage('data:text/html;base64,PGI+', 'x1').error);
  const r = g.addImage(png, 'img123abc');
  assert.strictEqual(r.id, 'img123abc');
  g.save({ questions: [{ type: 'tf', text: 'pic', image: 'img123abc', correct: [0] }] });
  g.join('a', 'Ann');
  let v = g.viewFor('a');
  assert.ok(!JSON.stringify(v).includes('img123abc'), 'players cannot see pictures before the game');
  assert.strictEqual(g.start(), null);
  v = g.viewFor('a');
  assert.strictEqual(v.question.image, '/quiz-img/q1/img123abc');
  assert.match(g.addImage(png, 'later').error, /Finish/);
  console.log('quiz pictures ok');
}

{ // ties share first place; early end; all-time quiz stats
  const g = make();
  g.save({ questions: [{ type: 'tf', text: 'a', correct: [0] }, { type: 'tf', text: 'b', correct: [0] }] });
  g.join('a', 'Ann'); g.join('b', 'Ben'); g.join('c', 'Cal');
  g.start(); advance(g, 3600);
  g.answer('a', { choice: 0 }); g.answer('b', { choice: 0 }); g.answer('c', { choice: 1 });
  assert.strictEqual(g.phase, 'reveal');
  g.end();
  const res = g.result;
  assert.strictEqual(res.played, 1);
  assert.deepStrictEqual(res.winners.sort(), ['a', 'b']);
  assert.deepStrictEqual(res.standings.map(s => s.place), [1, 1, 3]);
  const rk = new Rankings(null);
  rk.applyQuiz(res);
  assert.strictEqual(rk.quizBadge('a').wins, 1);
  assert.strictEqual(rk.quizBadge('a').title, 'Apprentice');
  assert.strictEqual(rk.quizBadge('c').wins, 0);
  assert.strictEqual(rk.quizBadge('c').podiums, 0, 'zero score is not a podium');
  const lb = rk.quizLeaderboard();
  assert.strictEqual(lb.length, 3);
  assert.strictEqual(lb[2].name, 'Cal');
  assert.strictEqual(rk.leaderboard().length, 0, 'quiz players do not appear in casino ranks');
  // solo games do not count
  const solo = make(); solo.save({ questions: [{ type: 'tf', text: 'a', correct: [0] }] }); solo.join('z', 'Zed');
  solo.start(); advance(solo, 3600); solo.answer('z', { choice: 0 }); solo.next();
  assert.strictEqual(solo.phase, 'final');
  assert.strictEqual(rk.applyQuiz(solo.result), null);
  // nobody scores: no winner
  const none = make(); none.save({ questions: [{ type: 'tf', text: 'a', correct: [0] }] }); none.join('x', 'X'); none.join('y', 'Y');
  none.start(); advance(none, 3600); advance(none, 20001); none.next();
  assert.deepStrictEqual(none.result.winners, []);
  console.log('quiz winners and rankings ok');
}

{ // answer picture and note stay hidden until the reveal
  const g = make();
  const png = 'data:image/png;base64,' + Buffer.from('x').toString('base64');
  g.addImage(png, 'qpic00001'); g.addImage(png, 'apic00001');
  g.save({ questions: [{ type: 'tf', text: 'pic', image: 'qpic00001', blur: true, revealImage: 'apic00001', revealText: 'Secret note', correct: [0] }] });
  g.join('a', 'Ann'); g.join('b', 'Ben');
  assert.strictEqual(g.start(), null);
  for (const step of ['intro', 'question']) {
    const txt = JSON.stringify(g.viewFor('a'));
    assert.ok(!txt.includes('apic00001') && !txt.includes('Secret note'), 'answer hidden during ' + step);
    assert.strictEqual(g.viewFor('a').question.blur, true);
    advance(g, 3600);
  }
  g.answer('a', { choice: 0 }); g.answer('b', { choice: 1 });
  const v = g.viewFor('b');
  assert.strictEqual(v.reveal.image, '/quiz-img/q1/apic00001');
  assert.strictEqual(v.reveal.text, 'Secret note');
  g.pruneImages();
  assert.ok(g.images.has('apic00001'), 'answer pictures are kept');
  console.log('quiz answer reveal ok');
}
