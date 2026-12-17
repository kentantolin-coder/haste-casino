// Better Together: the levels and the platform physics, shared by the server and the browser.
// Each browser moves its own character with step(); the server runs the world (crates, switches, gates,
// crumbling floors, the rising ink, checkpoints, the exit) from the positions the browsers report.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const T = 32; // tile size
  // Jumps reach about 2.5 tiles, so a 3-tile wall needs a partner's head and 4 tiles a crate as well.
  const P = { G: 1900, RUN: 200, ACC: 2400, AIR: 1700, JUMP: 585, CUT: 0.42, MAXFALL: 950, W: 20, H: 28,
    CLIMB: 150, COYOTE: 0.09, BUFFER: 0.12, BOUNCE: 1000, YANK_RANGE: 10 * T };
  const ROLES = {
    lumo: { name: 'Lumo', emoji: '🏮', power: 'Pull', color: '#ffc94a', does: 'carries crates and pulls Fen across gaps' },
    fen: { name: 'Fen', emoji: '🦊', power: 'Grow', color: '#ff8a3c', does: 'grows vines, bridges and bouncy flowers from seeds' },
  };
  // power-ups: touch one to use it. They come back a while after they're taken.
  const POWERS = {
    star: { emoji: '⭐', name: 'Starlight', ms: 8000, does: 'thorns, spikes, attacks and the Gloom can\'t hurt you' },
    feather: { emoji: '🪶', name: 'Feather', ms: 15000, does: 'you jump much higher' },
    swift: { emoji: '👟', name: 'Swift Boots', ms: 15000, does: 'you run much faster' },
    bubble: { emoji: '🫧', name: 'Bubble', ms: 0, does: 'saves you from one hit' },
  };
  const ITEM_GLYPH = { S: 'star', J: 'feather', R: 'swift', H: 'bubble' };
  const ITEM_BACK_MS = 25000;
  const MODS = { feather: { jump: 1.18 }, swift: { run: 1.45 } };
  const GATE_DELAY = 1200; // a gate stays open this long after its switches are let go
  const CRUMBLE_MS = 450, CRUMBLE_BACK_MS = 3000;

  // ---------------------------------------------------------------- levels
  // Glyphs: # rock, ~ crumbly floor, = ledge you can jump up through, ^ thorns, a-d switch, A-D gate
  // (open while every switch of its letter is pressed), k crate, v vine seed, > < bridge seeds,
  // * flower seed, F checkpoint, E exit door, 1 Lumo's start, 2 Fen's start, m-t signs.
  function build(w, h, fn) {
    const g = Array.from({ length: h }, () => Array(w).fill('.'));
    const fill = (x0, y0, x1, y1, c) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c; };
    const put = (x, y, c) => { g[y][x] = c; };
    fn(fill, put);
    return g.map(r => r.join(''));
  }
  const LEVELS = [
    {
      key: '0', name: 'First Light', theme: 0, sub: 'Learn the ropes together', par: 60,
      map: build(70, 14, (fill, put) => {
        fill(0, 12, 69, 13, '#');
        put(2, 11, '1'); put(4, 11, '2'); put(7, 11, 'm');
        fill(11, 11, 69, 11, '#');
        fill(15, 10, 69, 10, '#');
        // a wall too tall to jump alone, with a gate the far switch opens
        put(21, 7, '#'); put(22, 7, '#'); fill(21, 8, 22, 9, 'A');
        put(18, 9, 'n'); put(26, 9, 'a'); put(28, 9, 'o');
        // a crate for the switch that holds the next gate open
        put(31, 9, 'p'); put(33, 9, 'k'); put(35, 9, 'b');
        fill(47, 0, 47, 4, '#'); fill(47, 5, 47, 9, 'B');
        // a cliff and a vine seed
        put(53, 9, 'q'); put(57, 9, 'v');
        fill(58, 4, 69, 9, '#');
        put(61, 3, 'r');
        fill(65, 2, 66, 3, 'E');
        // power-ups
        put(9, 10, 'J');
        put(40, 8, 'R');
      }),
      signs: {
        m: 'Move with ← → (or A D) and jump with Space. Each of you has a power: press E to use it.',
        n: 'Too tall to jump? Stand still and let your partner jump on your head!',
        o: 'Stand on the switch to open the gate for your partner.',
        p: 'Lumo: press E next to the crate to pick it up, and E again to put it down. Leave it on the switch!',
        q: 'Fen: press E next to the seed to grow a vine. Climb it with ↑ (or W).',
        r: 'Both of you step into the door to finish!',
      },
    },
    {
      key: '1', name: 'Bramble Bridges', theme: 1, sub: 'Thorns, crumbly floors and a gap too wide to jump', par: 75,
      map: build(80, 14, (fill, put) => {
        fill(0, 10, 8, 13, '#');
        put(2, 9, '1'); put(4, 9, '2'); put(6, 9, 'm'); put(8, 9, '>');
        fill(9, 13, 16, 13, '#'); fill(9, 12, 16, 12, '^');
        fill(17, 9, 26, 13, '#');
        put(20, 8, 'F'); put(23, 8, 'n');
        fill(27, 13, 36, 13, '#'); fill(27, 12, 36, 12, '^'); fill(27, 9, 36, 9, '~');
        fill(37, 9, 44, 13, '#');
        put(38, 8, 'F'); put(40, 8, 'o');
        fill(45, 13, 50, 13, '#'); fill(45, 12, 50, 12, '^');
        fill(42, 6, 52, 6, '#');
        fill(51, 9, 79, 13, '#');
        put(54, 8, 'p'); put(56, 8, 'c'); put(58, 8, 'c');
        fill(61, 0, 61, 3, '#'); fill(61, 4, 61, 8, 'C');
        put(63, 8, 'q'); put(66, 8, '*');
        fill(63, 4, 76, 4, '=');
        fill(72, 2, 73, 3, 'E');
        // power-ups
        put(21, 7, 'H');
        put(55, 7, 'S');
      }),
      signs: {
        m: 'Fen: grow a bridge over the thorns (E by the seed).',
        n: 'Crumbly floor! It drops away a moment after you step on it. Keep running.',
        o: 'Too wide to jump. Lumo, get on the high ledge (jump off Fen\'s head), cross, then press E to pull Fen over to you.',
        p: 'This gate needs both switches pressed at once. Then run!',
        q: 'Fen: grow a bouncy flower and jump on it.',
      },
    },
    {
      key: 'b3', name: 'BOSS: The Pebble Golem', theme: 0, sub: 'Your first boss: dodge the rocks, then strike together', par: 55,
      boss: { kind: 'golem', lash: 'rock', name: 'The Pebble Golem', hp: 2, x0: 8, x1: 28, floor: 13, top: 0, intro: 3000,
        phases: [
          { len: 6000, period: 1800, warn: 1100, hot: 600, spikes: 0, lashes: 2, tired: 7000 },
          { len: 6500, period: 1500, warn: 1000, hot: 600, spikes: 0, lashes: 3, tired: 6500 },
        ] },
      map: build(36, 16, (fill, put) => {
        fill(0, 13, 35, 15, '#'); fill(0, 0, 0, 12, '#'); fill(35, 0, 35, 12, '#');
        put(2, 12, '1'); put(4, 12, '2'); put(6, 12, 'm');
        put(9, 12, 'a'); put(26, 12, 'a'); put(11, 12, 'n');
        fill(13, 11, 16, 11, '='); fill(20, 11, 23, 11, '=');
        fill(28, 0, 28, 8, '#'); fill(28, 9, 28, 12, 'D');
        fill(31, 11, 32, 12, 'E');
        // power-ups
        put(14, 9, 'H');
      }),
      signs: {
        m: 'The Pebble Golem! Red shadows show where its rocks will fall. Step out of them!',
        n: 'When it sits down to rest, stand on BOTH gold switches at the same time to strike it. Grab the bubble: it saves you from one hit.',
      },
    },
    {
      key: '2', name: 'The Rising Ink', theme: 2, sub: 'Climb before the ink catches you', par: 80,
      ink: { delay: 6000, speed: 8, catchUp: 45, lead: 10, reset: 8 }, // px/s; catches up when more than `lead` rows behind
      map: build(24, 44, (fill, put) => {
        fill(0, 0, 0, 43, '#'); fill(23, 0, 23, 43, '#'); fill(1, 42, 22, 43, '#');
        put(3, 41, '1'); put(5, 41, '2'); put(8, 41, 'm');
        fill(8, 40, 12, 40, '='); fill(14, 38, 18, 38, '='); fill(9, 36, 13, 36, '='); fill(7, 34, 11, 34, '=');
        fill(1, 32, 6, 32, '#');
        put(2, 31, 'v'); put(4, 31, 'F'); put(6, 31, 'n');
        fill(3, 24, 10, 24, '#');
        put(4, 23, 'F'); put(6, 23, 'o'); put(8, 23, 'k');
        fill(11, 20, 22, 20, '#');
        put(12, 19, 'F'); put(15, 19, 'p'); put(20, 19, '*');
        fill(14, 13, 22, 13, '=');
        fill(17, 11, 18, 12, 'E');
        // power-ups
        put(11, 38, 'J');
        put(17, 18, 'H');
      }),
      signs: {
        m: 'The ink is rising! Jump up the ledges. If either of you is caught, you both go back to the last flag.',
        n: 'Fen: grow the vine, then climb.',
        o: 'Four tiles is too high even off a head. Lumo: put the crate by the wall, Fen stands on it, Lumo jumps off Fen\'s head, then pulls Fen up with E.',
        p: 'Fen: one more bouncy flower to the door!',
      },
    },
    {
      key: '3', name: 'Mossy Locks', theme: 1, sub: 'Switches, a crate and a long climb', par: 70, gate: 1100,
      map: build(76, 14, (fill, put) => {
        fill(0, 12, 75, 13, '#');
        put(2, 11, '1'); put(4, 11, '2'); put(6, 11, 'm');
        // two switches, one gate: stand on both, then run through together
        put(9, 11, 'c'); put(11, 11, 'c');
        fill(14, 0, 14, 6, '#'); fill(14, 7, 14, 11, 'C');
        // a crate for the switch that holds gate A open
        put(18, 11, 'k'); put(21, 11, 'n'); put(25, 11, 'a');
        fill(29, 0, 29, 6, '#'); fill(29, 7, 29, 11, 'A');
        put(31, 11, 'F');
        // thorns: Fen grows a bridge
        put(34, 11, 'o'); put(35, 11, '>');
        fill(36, 12, 45, 12, '^');
        fill(46, 11, 75, 11, '#');
        put(48, 10, 'F');
        // a cliff and a vine
        put(52, 10, 'p'); put(55, 10, 'v');
        fill(56, 5, 75, 10, '#');
        put(59, 4, 'F'); put(63, 4, 'q');
        fill(70, 3, 71, 4, 'E');
        // power-ups
        put(5, 10, 'R');
        put(40, 9, 'J');
      }),
      signs: {
        m: 'This gate needs both switches pressed at the same time. Then run through together!',
        n: 'Lumo: carry the crate onto the switch to hold gate A open.',
        o: 'Fen: grow a bridge over the thorns, then hop up onto it.',
        p: 'Fen: grow the vine. Both of you climb.',
        q: 'Into the door, both of you!',
      },
    },
    {
      key: 'b1', name: 'BOSS: The Bramble King', theme: 1, sub: 'Dodge his thorns, then strike together', par: 75,
      // He attacks, then tires. While he's worn out, both switches pressed at once strike him. Three strikes win.
      boss: { kind: 'bramble', name: 'The Bramble King', hp: 3, x0: 8, x1: 34, floor: 13, top: 0, intro: 3000,
        phases: [
          { len: 6800, period: 1700, warn: 1000, hot: 600, spikes: 4, lashes: 0, tired: 6500 },
          { len: 7500, period: 1500, warn: 900, hot: 600, spikes: 4, lashes: 2, lashEvery: 2, tired: 6000 },
          { len: 7800, period: 1300, warn: 800, hot: 550, spikes: 5, lashes: 2, lashEvery: 1, tired: 5500 },
        ] },
      map: build(44, 16, (fill, put) => {
        fill(0, 13, 43, 15, '#'); fill(0, 0, 0, 12, '#'); fill(43, 0, 43, 12, '#');
        put(2, 12, '1'); put(4, 12, '2'); put(6, 12, 'm');
        put(10, 12, 'a'); put(32, 12, 'a'); put(13, 12, 'n');
        fill(15, 11, 18, 11, '='); fill(25, 11, 28, 11, '=');
        // his den, shut until he falls
        fill(35, 0, 35, 8, '#'); fill(35, 9, 35, 12, 'D');
        fill(39, 11, 40, 12, 'E');
        // power-ups
        put(16, 9, 'S');
        put(27, 9, 'H');
      }),
      signs: {
        m: 'The Bramble King! Red shadows show where his thorns strike next: step out of them, or jump the short ones.',
        n: 'When he slumps and his heart glows, he\'s worn out. Stand on BOTH gold switches at the same time to strike him!',
      },
    },
    {
      key: '4', name: 'Crumble Cascade', theme: 0, sub: 'Floors that fall away faster, and a gap only a pull can cross', par: 80, crumble: 400,
      map: build(84, 16, (fill, put) => {
        fill(0, 12, 9, 15, '#');
        put(2, 11, '1'); put(4, 11, '2'); put(6, 11, 'm');
        // a crumbly bridge over thorns: one at a time, and keep running
        fill(10, 12, 19, 12, '~'); fill(10, 15, 19, 15, '#'); fill(10, 14, 19, 14, '^');
        fill(20, 12, 31, 15, '#');
        put(22, 11, 'F'); put(25, 11, 'n'); put(28, 11, '*');
        // the flower bounces you up to a ledge, and a crumbly path runs high over a thorn pit
        fill(24, 6, 33, 6, '=');
        fill(32, 15, 43, 15, '#'); fill(32, 14, 43, 14, '^');
        fill(34, 6, 43, 6, '~');
        fill(44, 6, 57, 15, '#');
        put(46, 5, 'F'); put(49, 5, 'o');
        // a gap too wide to jump: Lumo goes over the high shelf and pulls Fen across
        fill(55, 3, 67, 3, '#');
        fill(58, 15, 65, 15, '#'); fill(58, 14, 65, 14, '^');
        fill(66, 6, 83, 15, '#');
        put(70, 5, 'F'); put(74, 5, 'p');
        fill(80, 4, 81, 5, 'E');
        // power-ups
        put(21, 10, 'H');
        put(50, 4, 'S');
      }),
      signs: {
        m: 'Crumbly floor! It drops a moment after you step on it and comes back a few seconds later. Cross one at a time.',
        n: 'Fen: grow a bouncy flower. Jump on it to reach the ledge above.',
        o: 'Too wide to jump. Lumo: jump off Fen\'s head onto the shelf, run across, drop down, then pull Fen over with E.',
        p: 'Nearly there!',
      },
    },
    {
      key: '5', name: 'The Ink Well', theme: 2, sub: 'A deeper climb, and the ink is quicker', par: 95, crumble: 380,
      ink: { delay: 7000, speed: 11, catchUp: 45, lead: 10, reset: 8 },
      map: build(26, 52, (fill, put) => {
        fill(0, 0, 0, 51, '#'); fill(25, 0, 25, 51, '#'); fill(1, 50, 24, 51, '#');
        put(3, 49, '1'); put(5, 49, '2'); put(8, 49, 'm');
        // ledges to hop up
        fill(8, 48, 12, 48, '='); fill(14, 46, 18, 46, '='); fill(9, 44, 13, 44, '='); fill(7, 42, 11, 42, '=');
        fill(1, 40, 6, 40, '#');
        put(5, 39, 'F'); put(3, 39, '*');
        // the flower bounces you up through the boards above
        fill(1, 33, 8, 33, '='); fill(9, 33, 16, 33, '#');
        put(6, 32, 'n'); put(13, 32, 'k');
        // four tiles up: crate, head, then a pull
        fill(16, 29, 24, 29, '#');
        put(20, 28, 'F'); put(18, 28, 'o'); put(23, 28, 'v');
        // the vine up, then quick hops over crumbly ledges
        fill(14, 22, 22, 22, '#');
        put(16, 21, 'p');
        fill(9, 20, 12, 20, '~');
        fill(2, 18, 8, 18, '#');
        put(3, 17, 'F'); put(6, 17, '*');
        fill(2, 11, 12, 11, '=');
        put(5, 10, 'q');
        fill(10, 9, 11, 10, 'E');
        // power-ups
        put(17, 44, 'J');
      }),
      signs: {
        m: 'The ink is back, and faster! Hop up the boards.',
        n: 'Too high, even off a head. Lumo: put the crate at the edge. Fen stands on it, Lumo jumps off Fen\'s head, then pulls Fen up.',
        o: 'Fen: grow the vine. Climb, then step off to the left.',
        p: 'The crumbly ledge drops fast. Jump, then jump again!',
        q: 'Made it! Into the door.',
      },
    },
    {
      key: 'b4', name: 'BOSS: The Crumble Crab', theme: 3, sub: 'Claws, spikes, and a crate to carry', par: 85,
      boss: { kind: 'crab', lash: 'claw', name: 'The Crumble Crab', hp: 3, x0: 8, x1: 34, floor: 13, top: 0, intro: 4000, resetCrates: true,
        phases: [
          { len: 7000, period: 1700, warn: 950, hot: 600, spikes: 3, lashes: 1, tired: 8000 },
          { len: 7500, period: 1500, warn: 900, hot: 600, spikes: 4, lashes: 2, lashEvery: 2, tired: 7500 },
          { len: 8000, period: 1300, warn: 800, hot: 550, spikes: 4, lashes: 2, tired: 7000 },
        ] },
      map: build(44, 16, (fill, put) => {
        fill(0, 13, 43, 15, '#'); fill(0, 0, 0, 12, '#'); fill(43, 0, 43, 12, '#');
        put(2, 12, '1'); put(4, 12, '2'); put(6, 12, 'm');
        put(14, 12, 'k'); put(12, 12, 'n');
        put(10, 12, 'a'); put(21, 12, 'a'); put(32, 12, 'a');
        fill(16, 11, 19, 11, '='); fill(25, 11, 28, 11, '=');
        fill(35, 0, 35, 8, '#'); fill(35, 9, 35, 12, 'D');
        fill(39, 11, 40, 12, 'E');
        // power-ups
        put(17, 9, 'R'); put(26, 9, 'S');
      }),
      signs: {
        m: 'The Crumble Crab! Dodge the red shadows: jump the short spikes, step away from the claws.',
        n: 'It needs all three switches pressed at once: the crate on one, each of you on another. Every strike knocks the crate back!',
      },
    },
    {
      key: '6', name: 'Drop Zone', theme: 3, sub: 'The Gloom is coming. Keep moving!', par: 80, gate: 1000, crumble: 380,
      chase: { delay: 9000, speed: 14, catchUp: 50, lead: 11, reset: 8 }, // the Gloom: a wall of dark from the left
      map: build(80, 16, (fill, put) => {
        fill(0, 13, 27, 15, '#');
        put(1, 12, '1'); put(3, 12, '2'); put(5, 12, 'm');
        // a ledge only a boost reaches, with the crate that holds gate A
        fill(7, 10, 12, 10, '#'); put(9, 9, 'k');
        put(13, 12, 'a'); put(17, 12, 'n');
        fill(22, 0, 22, 9, '#'); fill(22, 10, 22, 12, 'A');
        put(24, 12, 'F'); put(27, 12, '>');
        fill(28, 14, 37, 14, '^'); fill(28, 15, 37, 15, '#');
        fill(38, 12, 50, 15, '#');
        put(40, 11, 'F'); put(42, 11, 'o');
        // both switches, then run through the gate and over the crumbly floor together
        put(45, 11, 'd'); put(46, 11, 'd');
        fill(48, 0, 48, 6, '#'); fill(48, 7, 48, 11, 'D');
        fill(51, 12, 56, 12, '~'); fill(51, 14, 56, 14, '^'); fill(51, 15, 56, 15, '#');
        fill(57, 12, 79, 15, '#');
        put(61, 11, 'p'); put(66, 11, 'v');
        fill(67, 5, 79, 11, '#');
        put(69, 4, 'F'); put(71, 4, 'q');
        fill(75, 3, 76, 4, 'E');
        // power-ups
        put(25, 11, 'R');
        put(44, 10, 'H');
      }),
      signs: {
        m: 'The Gloom creeps in from the left. If it touches either of you, you both go back to the flag. The crate is up on that ledge: Lumo, jump off Fen\'s head to get up there.',
        n: 'Lumo: from the end of the ledge, drop the crate onto the switch below.',
        o: 'Stand on both switches, then run together: the floor past the gate crumbles!',
        p: 'Fen: one more vine.',
        q: 'Into the door!',
      },
    },
    {
      key: '7', name: 'Night Garden', theme: 2, sub: 'The Gloom is faster now', par: 90, crumble: 360,
      chase: { delay: 9000, speed: 16, catchUp: 55, lead: 10, reset: 8 },
      map: build(90, 18, (fill, put) => {
        fill(0, 15, 14, 17, '#');
        put(2, 14, '1'); put(4, 14, '2'); put(6, 14, 'm'); put(10, 14, '*');
        fill(15, 16, 34, 16, '^'); fill(15, 17, 34, 17, '#');
        // up through the boards to the high path
        fill(7, 8, 20, 8, '=');
        fill(21, 8, 28, 9, '#');
        put(23, 7, 'F'); put(25, 7, 'n');
        // a crumbly shelf over the gap: Lumo runs it, then pulls Fen across
        fill(30, 5, 37, 5, '~');
        fill(35, 8, 52, 9, '#'); fill(35, 10, 48, 17, '#');
        put(37, 7, 'F'); put(39, 7, 'k'); put(43, 7, 'o');
        // a wall four tiles high
        fill(49, 4, 52, 9, '#'); fill(49, 10, 52, 17, '#');
        fill(53, 10, 57, 17, '#');
        put(55, 9, 'F'); put(56, 9, 'p');
        // boards over the thorns
        fill(58, 16, 73, 16, '^'); fill(58, 17, 73, 17, '#');
        fill(59, 10, 61, 10, '='); fill(64, 10, 66, 10, '='); fill(69, 10, 71, 10, '=');
        fill(74, 10, 89, 17, '#');
        put(78, 9, 'q');
        fill(84, 8, 85, 9, 'E');
        // power-ups
        put(12, 13, 'S');
        put(57, 8, 'J');
      }),
      signs: {
        m: 'Fen: a bouncy flower takes you both up to the boards.',
        n: 'The shelf crumbles! Lumo: jump off Fen\'s head, run across, then pull Fen over.',
        o: 'Four tiles high. Crate at the wall, Fen on the crate, Lumo off Fen\'s head, then a pull.',
        p: 'Jump from board to board. Don\'t look down!',
        q: 'The door!',
      },
    },
    {
      key: 'b5', name: 'BOSS: The Gloom Wraith', theme: 2, sub: 'Shadows fall fast. One switch is up high', par: 90,
      boss: { kind: 'wraith', lash: 'shadow', name: 'The Gloom Wraith', hp: 3, x0: 8, x1: 34, floor: 13, top: 0, intro: 3500,
        phases: [
          { len: 7500, period: 1500, warn: 900, hot: 600, spikes: 3, lashes: 2, lashEvery: 2, tired: 7000 },
          { len: 8000, period: 1300, warn: 800, hot: 550, spikes: 4, lashes: 2, tired: 6500 },
          { len: 8500, period: 1150, warn: 750, hot: 500, spikes: 4, lashes: 3, tired: 6000 },
        ] },
      map: build(44, 16, (fill, put) => {
        fill(0, 13, 43, 15, '#'); fill(0, 0, 0, 12, '#'); fill(43, 0, 43, 12, '#');
        put(2, 12, '1'); put(4, 12, '2'); put(6, 12, 'm');
        put(10, 12, 'a'); put(22, 10, 'a'); put(13, 12, 'n');
        fill(15, 11, 18, 11, '='); fill(20, 11, 24, 11, '='); fill(27, 11, 30, 11, '=');
        fill(35, 0, 35, 8, '#'); fill(35, 9, 35, 12, 'D');
        fill(39, 11, 40, 12, 'E');
        // power-ups
        put(16, 9, 'S'); put(29, 9, 'H');
      }),
      signs: {
        m: 'The Gloom Wraith! Its shadows fall quicker than any boss so far. Spikes can\'t reach you up on the boards.',
        n: 'When it fades to rest: one of you on the switch down here, the other on the switch up on the middle board!',
      },
    },
    {
      key: '8', name: 'Thornstorm', theme: 3, sub: 'Thorns, a crate to carry, and the Gloom at full speed', par: 95, gate: 950, crumble: 340,
      chase: { delay: 8000, speed: 18, catchUp: 60, lead: 10, reset: 8 },
      map: build(96, 16, (fill, put) => {
        fill(0, 13, 9, 15, '#');
        put(2, 12, '1'); put(4, 12, '2'); put(6, 12, 'm');
        // boards over the thorns, one of them crumbly
        fill(10, 14, 25, 14, '^'); fill(10, 15, 25, 15, '#');
        fill(12, 13, 14, 13, '='); fill(17, 13, 19, 13, '~'); fill(21, 13, 23, 13, '=');
        fill(26, 13, 40, 15, '#');
        put(28, 12, 'F'); put(32, 12, 'k'); put(35, 12, 'n'); put(40, 12, '>');
        // carry the crate over the bridge to the switch
        fill(41, 14, 48, 14, '^'); fill(41, 15, 48, 15, '#');
        fill(49, 12, 70, 15, '#');
        put(50, 11, 'a');
        fill(59, 0, 59, 6, '#'); fill(59, 7, 59, 11, 'A');
        put(61, 11, 'F'); put(65, 11, 'o');
        // a wall: boost, then pull
        fill(71, 9, 95, 15, '#');
        put(75, 8, 'F'); put(78, 8, '*'); put(81, 8, 'p');
        fill(74, 3, 90, 3, '=');
        fill(86, 1, 87, 2, 'E');
        // power-ups
        put(30, 11, 'R');
        put(52, 10, 'H');
      }),
      signs: {
        m: 'Jump from board to board. The middle one crumbles, so don\'t stop on it!',
        n: 'Lumo: bring the crate. Fen: grow the bridge.',
        o: 'Lumo: up off Fen\'s head, then pull Fen up.',
        p: 'Last flower! Bounce up to the door.',
      },
    },
    {
      key: '9', name: 'The Last Light', theme: 2, sub: 'Everything you\'ve learned, with the ink at your heels', par: 120, gate: 900, crumble: 330,
      ink: { delay: 8000, speed: 13, catchUp: 45, lead: 10, reset: 8 },
      map: build(28, 60, (fill, put) => {
        fill(0, 0, 0, 59, '#'); fill(27, 0, 27, 59, '#'); fill(1, 58, 26, 59, '#');
        put(3, 57, '1'); put(5, 57, '2'); put(7, 57, 'm');
        // both switches open the gate to the vine
        put(10, 57, 'c'); put(12, 57, 'c');
        fill(15, 52, 15, 54, '#'); fill(15, 55, 15, 57, 'C');
        put(18, 57, 'F'); put(20, 57, 'v'); put(23, 57, 'n');
        fill(21, 51, 26, 51, '#');
        // a boost to the shelf, then crate, head and a pull to the ledge above
        fill(13, 48, 19, 48, '#'); put(14, 47, 'k');
        fill(2, 44, 12, 44, '#');
        put(9, 43, 'F'); put(4, 43, '*'); put(7, 43, 'o');
        // a flower, two boards, and a crumbly bridge
        fill(1, 37, 10, 37, '=');
        fill(12, 35, 16, 35, '=');
        fill(18, 33, 20, 33, '#'); fill(21, 33, 24, 33, '~'); fill(25, 33, 26, 33, '#');
        put(25, 32, 'v');
        // a crate holds the trapdoor open over the last flower
        fill(10, 26, 24, 26, '#');
        put(20, 25, 'F'); put(22, 25, 'k'); put(14, 25, 'd'); put(17, 25, '*'); put(11, 25, 'p');
        fill(1, 20, 14, 20, '#'); fill(15, 20, 19, 20, 'D'); fill(20, 20, 26, 20, '#');
        fill(14, 19, 20, 19, '=');
        put(8, 19, 'F'); put(11, 19, 'q');
        fill(4, 18, 5, 19, 'E');
        // power-ups
        put(8, 56, 'H');
        put(11, 42, 'S');
      }),
      signs: {
        m: 'The last climb! Both switches open the gate. Fen: grow the vine.',
        n: 'Lumo: jump off Fen\'s head onto the shelf to the left, then pull Fen up.',
        o: 'Fen: a flower to the boards above. Then run over the crumbly bridge one at a time.',
        p: 'Lumo: put the crate on the switch to open the trapdoor. Fen: grow the flower under it.',
        q: 'The last door. Together!',
      },
    },
    {
      key: 'b2', name: 'BOSS: The Ink Leviathan', theme: 2, sub: 'Climb above the tide, then strike while it rests', par: 100,
      // The tide floods the floor while it attacks; when it rests, the crate and both of you on the three switches strike it.
      boss: { kind: 'leviathan', name: 'The Ink Leviathan', hp: 3, x0: 6, x1: 36, floor: 17, top: 0, intro: 6000, resetCrates: true,
        tide: { y: 14.4, warn: 1800, rise: 1200, fall: 1500 },
        phases: [
          { len: 9000, start: 2600, period: 1800, warn: 1000, hot: 600, spikes: 0, lashes: 1, tired: 8000 },
          { len: 9500, start: 2600, period: 1500, warn: 900, hot: 600, spikes: 0, lashes: 2, tired: 7500 },
          { len: 10000, start: 2600, period: 1300, warn: 850, hot: 550, spikes: 0, lashes: 3, tired: 7000 },
        ] },
      map: build(46, 20, (fill, put) => {
        fill(0, 17, 45, 19, '#'); fill(0, 0, 0, 16, '#'); fill(45, 0, 45, 16, '#');
        fill(1, 13, 4, 13, '#'); // the start ledge, above the tide
        put(1, 12, '1'); put(3, 12, '2'); put(4, 12, 'm');
        put(7, 16, 'k'); put(9, 16, 'n');
        put(12, 16, 'a'); put(23, 16, 'a'); put(34, 16, 'a');
        // boards to climb above the tide
        fill(9, 15, 12, 15, '='); fill(18, 15, 22, 15, '='); fill(27, 15, 31, 15, '=');
        fill(10, 13, 14, 13, '='); fill(20, 13, 24, 13, '='); fill(30, 13, 34, 13, '=');
        fill(37, 0, 37, 10, '#'); fill(37, 11, 37, 16, 'D');
        fill(41, 15, 42, 16, 'E');
        // power-ups
        put(22, 11, 'H');
        put(32, 11, 'S');
      }),
      signs: {
        m: 'The Ink Leviathan! When the dashed line appears, the tide is coming: climb to the HIGH boards. Dodge the ink it spits.',
        n: 'When it rests, it needs all three switches at once: the crate on one, each of you on another. Lumo: it knocks the crate back after every strike!',
      },
    },
  ];

  // ---------------------------------------------------------------- parsing
  function parse(i) {
    const L = LEVELS[i], h = L.map.length, w = Math.max(...L.map.map(r => r.length));
    const cells = [], lv = { items: [], i, key: L.key, name: L.name, sub: L.sub, theme: L.theme || 0, gate: L.gate || GATE_DELAY, crumble: L.crumble || CRUMBLE_MS, chase: L.chase || null, boss: L.boss || null, w, h, cells, crates: [], seeds: [], plates: {}, gates: {}, flags: [], exits: [], signs: [], spawns: {}, ink: L.ink || null };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = L.map[y][x] || '.', idx = y * w + x;
      let keep = '.';
      if ('#~=^'.includes(c)) keep = c;
      else if (/[A-D]/.test(c)) { keep = c; (lv.gates[c] ||= []).push(idx); }
      else if (/[a-d]/.test(c)) (lv.plates[c.toUpperCase()] ||= []).push(idx);
      else if (c === 'k') lv.crates.push({ x: x * T, y: y * T });
      else if (c === 'v' || c === '>' || c === '<' || c === '*') lv.seeds.push({ id: lv.seeds.length, kind: { v: 'vine', '>': 'right', '<': 'left', '*': 'bloom' }[c], tx: x, ty: y });
      else if (c === 'F') lv.flags.push({ tx: x, ty: y });
      else if (c === 'E') lv.exits.push(idx);
      else if (c === '1') lv.spawns.lumo = { tx: x, ty: y };
      else if (c === '2') lv.spawns.fen = { tx: x, ty: y };
      else if (/[m-t]/.test(c)) lv.signs.push({ tx: x, ty: y, text: L.signs[c] || '' });
      else if (ITEM_GLYPH[c]) lv.items.push({ id: lv.items.length, kind: ITEM_GLYPH[c], tx: x, ty: y });
      cells.push(keep);
    }
    // what each seed grows into
    for (const s of lv.seeds) s.grow = growth(lv, s);
    return lv;
  }
  const baseSolid = (lv, x, y) => x < 0 || x >= lv.w || (y >= 0 && y < lv.h && /[#~A-D]/.test(lv.cells[y * lv.w + x]));
  function growth(lv, s) {
    const out = [];
    if (s.kind === 'vine') for (let y = s.ty, n = 0; y >= 0 && n < 9 && !baseSolid(lv, s.tx, y); y--, n++) out.push(y * lv.w + s.tx);
    else if (s.kind === 'right' || s.kind === 'left') {
      const d = s.kind === 'right' ? 1 : -1;
      for (let x = s.tx + d, n = 0; n < 12 && !baseSolid(lv, x, s.ty); x += d, n++) out.push(s.ty * lv.w + x);
    } else out.push(s.ty * lv.w + s.tx);
    return out;
  }

  // ---------------------------------------------------------------- the world as both sides see it
  // st: { open: { A: true }, broken: [idx], grown: [seed ids] }
  function world(lv, st = {}) {
    const W = { lv, open: st.open || {}, broken: new Set(st.broken || []), vine: new Set(), bridge: new Set(), bounce: new Set() };
    for (const id of st.grown || []) {
      const s = lv.seeds[id];
      if (!s) continue;
      const set = s.kind === 'vine' ? W.vine : s.kind === 'bloom' ? W.bounce : W.bridge;
      for (const i of s.grow) set.add(i);
    }
    return W;
  }
  function solid(W, x, y) {
    const lv = W.lv;
    if (x < 0 || x >= lv.w) return true;
    if (y < 0 || y >= lv.h) return false;
    const i = y * lv.w + x, c = lv.cells[i];
    if (c === '#') return true;
    if (c === '~') return !W.broken.has(i);
    if (c >= 'A' && c <= 'D') return !W.open[c];
    return W.bridge.has(i);
  }
  const oneWay = (W, x, y) => y >= 0 && y < W.lv.h && x >= 0 && x < W.lv.w && (W.lv.cells[y * W.lv.w + x] === '=' || W.bounce.has(y * W.lv.w + x));
  const cellAt = (W, x, y) => (x < 0 || y < 0 || x >= W.lv.w || y >= W.lv.h ? '#' : W.lv.cells[y * W.lv.w + x]);

  // ---------------------------------------------------------------- one character, one step
  // pl: { x, y, vx, vy, ground, climb, coyote, buffer, fly, face }
  // inp: { l, r, u, d, j (jump held), jp (jump pressed this step) }
  // boxes: crates [{ x, y, w, h }] are solid; heads [{ x, y, w }] can be stood on.
  function fresh(x, y) { return { x, y, vx: 0, vy: 0, ground: false, climb: false, coyote: 0, buffer: 0, fly: 0, face: 1 }; }
  function onVine(W, pl) {
    const cx = Math.floor((pl.x + P.W / 2) / T);
    for (const yy of [pl.y + 4, pl.y + P.H / 2, pl.y + P.H - 2]) if (W.vine.has(Math.floor(yy / T) * W.lv.w + cx)) return true;
    return false;
  }
  function step(pl, inp, W, dt, boxes = [], heads = []) {
    const ev = {};
    // being pulled by Lumo: a straight flight to Lumo that nothing but the end stops
    if (pl.fly > 0) {
      pl.fly -= dt; pl.x += pl.vx * dt; pl.y += pl.vy * dt; pl.ground = false; pl.climb = false;
      if (pl.fly <= 0) { pl.fly = 0; pl.vx *= 0.15; pl.vy = 0; ev.arrive = true; }
      return ev;
    }
    const dir = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
    if (dir) pl.face = dir;
    pl.buffer = inp.jp ? P.BUFFER : Math.max(0, pl.buffer - dt);
    const vine = onVine(W, pl);
    if (pl.climb && !vine) pl.climb = false;
    if (!pl.climb && vine && (inp.u || inp.d) && !inp.jp) { pl.climb = true; pl.vx *= 0.3; }
    // sideways
    const jv = P.JUMP * (pl.jumpMul || 1);
    const target = dir * P.RUN * (pl.runMul || 1) * (pl.climb ? 0.6 : 1), acc = (pl.ground || pl.climb ? P.ACC : P.AIR) * dt;
    pl.vx = pl.vx < target ? Math.min(target, pl.vx + acc) : Math.max(target, pl.vx - acc);
    // up and down
    if (pl.climb) {
      pl.vy = ((inp.d ? 1 : 0) - (inp.u ? 1 : 0)) * P.CLIMB;
      if (pl.buffer > 0) { pl.climb = false; pl.vy = -jv * 0.9; pl.buffer = 0; ev.jump = true; }
    } else {
      if (pl.buffer > 0 && (pl.ground || pl.coyote > 0)) { pl.vy = -jv; pl.buffer = 0; pl.coyote = 0; pl.ground = false; ev.jump = true; }
      if (!inp.j && pl.vy < -jv * P.CUT && !pl.bouncing) pl.vy = -jv * P.CUT;
      pl.vy = Math.min(P.MAXFALL, pl.vy + P.G * dt);
    }
    moveX(pl, pl.vx * dt, W, boxes);
    const wasGround = pl.ground;
    const land = moveY(pl, pl.vy * dt, W, boxes, heads);
    pl.ground = !!land;
    if (land) {
      pl.bouncing = false;
      if (!wasGround) ev.land = true;
      if (land === 'bounce') { pl.vy = -P.BOUNCE; pl.ground = false; pl.bouncing = true; ev.bounce = true; }
    }
    if (pl.vy >= 0) pl.bouncing = false;
    pl.coyote = pl.ground || pl.climb ? P.COYOTE : Math.max(0, pl.coyote - dt);
    return ev;
  }
  const overlap = (ax, ay, aw, ah, b) => ax < b.x + b.w && ax + aw > b.x && ay < b.y + b.h && ay + ah > b.y;
  function moveX(pl, dx, W, boxes) {
    if (!dx) return;
    pl.x += dx;
    const t0 = Math.floor(pl.y / T), t1 = Math.floor((pl.y + P.H - 0.01) / T);
    const tx = dx > 0 ? Math.floor((pl.x + P.W - 0.01) / T) : Math.floor(pl.x / T);
    for (let ty = t0; ty <= t1; ty++) if (solid(W, tx, ty)) { pl.x = dx > 0 ? tx * T - P.W : (tx + 1) * T; pl.vx = 0; break; }
    for (const b of boxes) if (overlap(pl.x, pl.y, P.W, P.H, b) && pl.y + P.H > b.y + 4) { pl.x = dx > 0 ? b.x - P.W : b.x + b.w; pl.vx = 0; }
  }
  // returns false, true (landed) or 'bounce'
  function moveY(pl, dy, W, boxes, heads) {
    const prevBottom = pl.y + P.H;
    pl.y += dy;
    const tx0 = Math.floor(pl.x / T), tx1 = Math.floor((pl.x + P.W - 0.01) / T);
    if (dy > 0) {
      const ty = Math.floor((pl.y + P.H - 0.01) / T);
      let land = false;
      for (let tx = tx0; tx <= tx1; tx++) {
        if (solid(W, tx, ty) || (oneWay(W, tx, ty) && prevBottom <= ty * T + 0.5 && !(pl.climb))) {
          land = W.bounce.has(ty * W.lv.w + tx) ? 'bounce' : land || true;
        }
      }
      if (land) { pl.y = ty * T - P.H; pl.vy = 0; return land; }
      for (const b of [...boxes, ...heads.map(hd => ({ x: hd.x, y: hd.y, w: hd.w, h: 4 }))]) {
        if (pl.x < b.x + b.w && pl.x + P.W > b.x && pl.y + P.H > b.y && prevBottom <= b.y + 0.5) { pl.y = b.y - P.H; pl.vy = 0; return true; }
      }
    } else if (dy < 0) {
      const ty = Math.floor(pl.y / T);
      for (let tx = tx0; tx <= tx1; tx++) if (solid(W, tx, ty)) { pl.y = (ty + 1) * T; pl.vy = 0; pl.bouncing = false; return false; }
      for (const b of boxes) if (overlap(pl.x, pl.y, P.W, P.H, b) && prevBottom - P.H >= b.y + b.h - 0.5) { pl.y = b.y + b.h; pl.vy = 0; return false; }
    }
    return false;
  }
  // what kills you: thorns, falling off, or the ink
  // extra: { gloom: x of the Gloom's edge, hot: the boss's attacks landing right now }
  function hazard(pl, W, inkY, extra) {
    if (pl.y > W.lv.h * T + 40) return 'fall';
    if (inkY != null && pl.y + P.H > inkY + 6) return 'ink';
    if (extra) {
      if (extra.gloom != null && pl.x < extra.gloom - 4) return 'gloom';
      for (const r of extra.hot || []) if (overlap(pl.x + 3, pl.y + 3, P.W - 6, P.H - 3, r)) return r.kind;
    }
    const tx0 = Math.floor((pl.x + 3) / T), tx1 = Math.floor((pl.x + P.W - 3) / T), ty0 = Math.floor(pl.y / T), ty1 = Math.floor((pl.y + P.H - 1) / T);
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      if (cellAt(W, tx, ty) === '^' && pl.y + P.H > ty * T + 14) return 'thorns';
    }
    return null;
  }
  // ---------------------------------------------------------------- bosses
  // The boss's state comes from the server: { hp, max, st: intro|attack|tired|hurt|down, t0, ph, seed }.
  // Its attacks follow from that and the clock alone, so every browser sees the same thorns at the same time.
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function waveRects(B, ph, seed, i) {
    const r = rng(seed * 7919 + i * 104729 + 17), out = [], used = new Set();
    const pick = () => {
      for (let k = 0; k < 20; k++) {
        const c = B.x0 + Math.floor(r() * (B.x1 - B.x0 - 1));
        if (used.has(c) || used.has(c + 1) || used.has(c - 1)) continue;
        used.add(c); used.add(c + 1);
        return c;
      }
      return null;
    };
    const lashes = ph.lashes && i % (ph.lashEvery || 1) === 0 ? ph.lashes : 0;
    for (let k = 0; k < lashes; k++) { const c = pick(); if (c != null) out.push({ x: c * T + 4, y: B.top * T, w: 2 * T - 8, h: (B.floor - B.top) * T, kind: B.lash || (B.kind === 'leviathan' ? 'spit' : 'lash') }); }
    for (let k = 0; k < (ph.spikes || 0); k++) { const c = pick(); if (c != null) out.push({ x: c * T + 2, y: (B.floor - 1) * T + 12, w: 2 * T - 4, h: T - 12, kind: 'spike' }); }
    return out;
  }
  function bossPlan(lv, bs, now) {
    const out = { warn: [], hot: [], tide: null, tideWarn: null };
    const B = lv && lv.boss;
    if (!B || !bs || bs.st !== 'attack') return out;
    const ph = B.phases[Math.min(bs.ph, B.phases.length - 1)], t = now - bs.t0, t1 = t - (ph.start || 0);
    const wave = Math.floor(t1 / ph.period);
    for (let i = Math.max(0, wave - 1); i <= wave; i++) {
      const rel = t1 - i * ph.period;
      if ((ph.start || 0) + i * ph.period + ph.warn + ph.hot > ph.len || rel < 0 || rel >= ph.warn + ph.hot) continue;
      (rel < ph.warn ? out.warn : out.hot).push(...waveRects(B, ph, bs.seed, i));
    }
    if (B.tide) {
      const td = B.tide, low = B.floor * T + 40, top = td.y * T;
      if (t < td.warn) out.tideWarn = top;
      else if (t < td.warn + td.rise) out.tide = low + (top - low) * (t - td.warn) / td.rise;
      else if (t < ph.len - td.fall) out.tide = top;
      else if (t < ph.len) out.tide = top + (low - top) * (t - (ph.len - td.fall)) / td.fall;
    }
    return out;
  }
  // the straight pull that carries Fen to (tx, ty)
  function yankVelocity(pl, tx, ty) {
    const dx = tx - pl.x, dy = ty - pl.y, t = Math.max(0.25, Math.min(0.6, Math.hypot(dx, dy) / 650));
    return { vx: dx / t, vy: dy / t, t };
  }
  // a closed gate between two points blocks the pull
  function gateBetween(W, ax, ay, bx, by) {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 8);
    for (let k = 1; k < n; k++) {
      const x = Math.floor((ax + (bx - ax) * k / n) / T), y = Math.floor((ay + (by - ay) * k / n) / T), c = cellAt(W, x, y);
      if (c >= 'A' && c <= 'D' && !W.open[c]) return true;
    }
    return false;
  }
  const spawnPos = (lv, role, at) => {
    const s = at || lv.spawns[role];
    return { x: s.tx * T + (T - P.W) / 2 + (at ? (role === 'lumo' ? -10 : 10) : 0), y: (s.ty + 1) * T - P.H };
  };
  return { T, P, ROLES, LEVELS, POWERS, MODS, ITEM_BACK_MS, GATE_DELAY, CRUMBLE_MS, CRUMBLE_BACK_MS, bossPlan, parse, world, solid, oneWay, cellAt, fresh, step, hazard, yankVelocity, gateBetween, spawnPos, onVine };
});
