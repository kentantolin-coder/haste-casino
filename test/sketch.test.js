const assert = require('assert');
const { SketchGame, norm, lev, PACKS } = require('../lib/sketch');
const { Rankings } = require('../lib/rankings');

let t = 1e6;
const make = () => { const g = new SketchGame('s1', 'host', {}); g.clock = () => t; return g; };

assert.strictEqual(norm(' Ice-Cream! '), 'icecream');
assert.strictEqual(lev('elephant', 'elephnt'), 1);
assert.ok(PACKS.classic.words.length > 1000 && PACKS.pinoy.words.length > 250, "big word packs");
assert.strictEqual(new Set(PACKS.classic.words.map(norm)).size, PACKS.classic.words.length, "no repeated words");

{ // settings and start rules
  const g = make();
  g.join('host', 'Kent');
  assert.match(g.start(), /at least 2/);
  g.join('a', 'Ann'); g.join('b', 'Ben');
  g.setSettings({ pack: 'custom', custom: 'one, two' });
  assert.match(g.start(), /3 custom words/);
  g.setSettings({ custom: 'Adobo, Lechon, Jeepney, adobo', drawTime: 60, turns: 'all' });
  assert.deepStrictEqual(g.settings.custom, ['Adobo', 'Lechon', 'Jeepney']);
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.totalTurns, 3);
  assert.strictEqual(g.phase, 'choose');
  assert.match(g.setSettings({ drawTime: 45 }), /when this game ends/);
  console.log('sketch settings ok');
}

{ // a full game: choosing, drawing, guessing, hints, secrecy, scoring
  const g = make();
  g.join('host', 'Kent'); g.join('a', 'Ann'); g.join('b', 'Ben');
  g.setSettings({ drawTime: 60 });
  g.start();
  const d = g.drawer, others = ['host', 'a', 'b'].filter(x => x !== d);
  let v = g.viewFor(d);
  assert.strictEqual(v.choices.length, 3);
  assert.strictEqual(g.viewFor(others[0]).choices, null, 'only the artist sees the choices');
  g.choose(others[0], 0);
  assert.strictEqual(g.phase, 'choose', 'others cannot choose');
  g.choose(d, 1);
  const word = g.choices[1];
  assert.strictEqual(g.phase, 'draw');
  v = g.viewFor(others[0]);
  assert.strictEqual(v.word, null); assert.ok(!JSON.stringify(v).includes(`"${word}"`), 'word hidden from guessers');
  assert.strictEqual(v.hint.length, word.length);
  assert.strictEqual(g.viewFor(d).word, word);
  // drawing: only the artist, values are checked
  assert.strictEqual(g.draw(others[0], { t: 's', c: '#111111', w: 9, p: [1, 2, 3, 4] }), null);
  assert.ok(g.draw(d, { t: 's', g: 1, c: '#111111', w: 9, p: [1, 2, 9999, -5] }));
  assert.deepStrictEqual(g.ops[0].p, [1, 2, 800, 0]);
  assert.strictEqual(g.draw(d, { t: 's', c: 'red;x', w: 9, p: [1, 2, 3, 4] }), null);
  assert.ok(g.draw(d, { t: 'f', g: 2, c: '#c0392b', x: 10, y: 10 }));
  assert.ok(g.undo(d)); assert.strictEqual(g.ops.length, 1);
  // the artist cannot spell it out
  assert.match(g.guess(d, `it is ${word}`), /can't type/);
  // wrong guess shows publicly; right guess scores and is hidden
  g.guess(others[0], 'zzzz');
  t += 10000;
  g.guess(others[0], word.toUpperCase());
  assert.ok(g.players[others[0]].score > 400, 'early guess scores well: ' + g.players[others[0]].score);
  assert.strictEqual(g.players[d].score, 45);
  v = g.viewFor(others[1]);
  assert.ok(!v.msgs.some(m => norm(m.text) === norm(word)), 'the right answer is not shown to others');
  g.guess(others[0], 'secret chat');
  assert.ok(!g.viewFor(others[1]).msgs.some(m => m.text === 'secret chat'), 'guessers chat privately');
  assert.ok(g.viewFor(d).msgs.some(m => m.text === 'secret chat'));
  // hints appear in the second half
  t += 30000; g.tick(); t += 15000; g.tick();
  if (norm(word).length >= 6) assert.ok(g.revealed.size >= 1, 'a letter was revealed');
  // last guesser gets it: the turn ends early
  g.guess(others[1], word);
  assert.strictEqual(g.phase, 'reveal');
  assert.ok(g.players[others[1]].score < g.players[others[0]].score, 'slower guess, fewer points');
  // two more turns with nobody guessing
  for (let k = 0; k < 2; k++) {
    t += 5000; g.tick(); assert.strictEqual(g.phase, 'choose');
    t += 12000; g.tick(); assert.strictEqual(g.phase, 'draw', 'a word is picked for a slow artist');
    t += 60000; g.tick(); assert.strictEqual(g.phase, 'reveal');
  }
  assert.ok(new Set(Object.values(g.players).map(p => p.drew)).size === 1, 'everyone drew once');
  t += 5000; g.tick();
  assert.strictEqual(g.phase, 'final');
  assert.strictEqual(g.result.standings[0].id, others[0]);
  assert.deepStrictEqual(g.result.winners, [others[0]]);
  v = g.viewFor('b');
  assert.ok(!JSON.stringify(v).match(/"(a|b|host)"/), 'no private ids in the view');
  const rk = new Rankings(null);
  rk.applyParty('sketch', g.result);
  assert.strictEqual(rk.partyBadge('sketch', others[0]).title, 'Sketcher');
  // play again
  assert.strictEqual(g.start(), null);
  assert.strictEqual(g.players[others[0]].score, 0);
  console.log('sketch game ok');
}

{ // artist leaving ends the turn
  const g = make();
  g.join('a', 'Ann'); g.join('b', 'Ben'); g.start();
  g.choose(g.drawer, 0);
  g.players[g.drawer].connected = false; g.tick();
  assert.strictEqual(g.phase, 'reveal');
  console.log('sketch artist leaves ok');
}
