// Simple doodles for Draw & Pass bots. Bots can't really draw, so they sketch the things a phrase names
// from this small library of stick drawings (strokes on the 800x600 board), the way a hurried player would.
// Each doodle is drawn in unit space (-1..1) and scaled into a box.
const TAU = Math.PI * 2;
const ring = (x, y, rx, ry = rx, a0 = 0, a1 = TAU, n = 22) => {
  const p = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); p.push([x + Math.cos(a) * rx, y + Math.sin(a) * ry]); }
  return p;
};
const L = (...xy) => { const p = []; for (let i = 0; i < xy.length; i += 2) p.push([xy[i], xy[i + 1]]); return p; };
const K = '#111111';

// name -> list of [colour, width index (0-3), points]
const SHAPES = {
  person: () => [[K, 1, ring(0, -0.62, 0.22)], [K, 1, L(0, -0.4, 0, 0.3)], [K, 1, L(-0.45, -0.15, 0, -0.1, 0.45, -0.15)], [K, 1, L(-0.35, 0.95, 0, 0.3, 0.35, 0.95)],
    [K, 0, L(-0.08, -0.65, -0.08, -0.62)], [K, 0, L(0.08, -0.65, 0.08, -0.62)], [K, 0, ring(0, -0.58, 0.1, 0.06, 0.3, 2.8, 8)]],
  cat: () => [[K, 1, ring(0, 0.35, 0.55, 0.4)], [K, 1, ring(0, -0.3, 0.32)], [K, 1, L(-0.28, -0.45, -0.22, -0.8, -0.08, -0.6)], [K, 1, L(0.08, -0.6, 0.22, -0.8, 0.28, -0.45)],
    [K, 0, L(-0.5, -0.25, -0.15, -0.28)], [K, 0, L(0.15, -0.28, 0.5, -0.25)], [K, 1, L(0.55, 0.4, 0.85, 0.1, 0.8, -0.2)]],
  dog: () => [[K, 1, ring(0, 0.2, 0.6, 0.32)], [K, 1, ring(-0.6, -0.25, 0.25)], [K, 1, L(-0.78, -0.4, -0.95, -0.05)], [K, 1, L(-0.45, -0.42, -0.3, -0.1)],
    [K, 1, L(-0.4, 0.45, -0.4, 0.9)], [K, 1, L(0.4, 0.45, 0.4, 0.9)], [K, 1, L(0.6, 0.1, 0.9, -0.2)]],
  animal: () => [[K, 1, ring(0, 0.1, 0.65, 0.35)], [K, 1, ring(-0.72, -0.35, 0.22)], [K, 1, L(-0.45, 0.4, -0.45, 0.9)], [K, 1, L(-0.2, 0.42, -0.2, 0.9)],
    [K, 1, L(0.25, 0.42, 0.25, 0.9)], [K, 1, L(0.5, 0.38, 0.5, 0.9)], [K, 1, L(0.65, 0, 0.9, 0.2)]],
  fish: () => [['#2980b9', 2, ring(-0.1, 0, 0.6, 0.35)], ['#2980b9', 2, L(0.45, 0, 0.9, -0.35, 0.9, 0.35, 0.45, 0)], [K, 1, ring(-0.4, -0.08, 0.05)]],
  bird: () => [[K, 1, ring(0, 0.1, 0.5, 0.4)], [K, 1, ring(-0.45, -0.4, 0.22)], ['#e67e22', 1, L(-0.67, -0.42, -0.9, -0.35, -0.67, -0.3)], [K, 1, ring(0.1, 0.05, 0.3, 0.18, 3.4, 6, 10)],
    ['#e67e22', 1, L(-0.1, 0.5, -0.1, 0.85)], ['#e67e22', 1, L(0.15, 0.5, 0.15, 0.85)]],
  sun: () => [['#f1c40f', 2, ring(0, 0, 0.4)], ...Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * TAU; return ['#e67e22', 1, L(Math.cos(a) * 0.55, Math.sin(a) * 0.55, Math.cos(a) * 0.9, Math.sin(a) * 0.9)]; })],
  moon: () => [['#f1c40f', 2, [...ring(0, 0, 0.7, 0.7, 0.9, 5.4), ...ring(0.3, 0, 0.5, 0.55, 4.9, 1.4).reverse()]]],
  star: () => [['#f1c40f', 2, Array.from({ length: 11 }, (_, i) => { const a = -Math.PI / 2 + (i / 10) * TAU, r = i % 2 ? 0.38 : 0.9; return [Math.cos(a) * r, Math.sin(a) * r]; })]],
  heart: () => [['#c0392b', 2, [...ring(-0.35, -0.25, 0.37, 0.37, Math.PI, TAU), ...ring(0.35, -0.25, 0.37, 0.37, Math.PI, TAU), [0, 0.8], [-0.72, -0.25]]]],
  house: () => [[K, 2, L(-0.7, 0.9, -0.7, -0.1, 0.7, -0.1, 0.7, 0.9, -0.7, 0.9)], ['#c0392b', 2, L(-0.85, -0.1, 0, -0.85, 0.85, -0.1)], ['#8b5a2b', 1, L(-0.15, 0.9, -0.15, 0.4, 0.15, 0.4, 0.15, 0.9)]],
  tree: () => [['#8b5a2b', 3, L(0, 0.95, 0, 0.1)], ['#27ae60', 3, ring(0, -0.3, 0.55, 0.5)]],
  car: () => [['#c0392b', 2, L(-0.9, 0.35, -0.9, 0, -0.45, 0, -0.25, -0.4, 0.35, -0.4, 0.55, 0, 0.9, 0, 0.9, 0.35, -0.9, 0.35)], [K, 2, ring(-0.5, 0.42, 0.18)], [K, 2, ring(0.5, 0.42, 0.18)]],
  bike: () => [[K, 1, ring(-0.55, 0.35, 0.35)], [K, 1, ring(0.55, 0.35, 0.35)], [K, 1, L(-0.55, 0.35, -0.1, -0.2, 0.3, -0.2, 0.55, 0.35)], [K, 1, L(-0.1, -0.2, 0, 0.35, 0.3, -0.2)], [K, 1, L(0.3, -0.2, 0.25, -0.45, 0.45, -0.45)]],
  ghost: () => [[K, 2, [...ring(0, -0.2, 0.55, 0.6, Math.PI, TAU), [0.55, 0.85], [0.3, 0.65], [0.1, 0.85], [-0.1, 0.65], [-0.3, 0.85], [-0.55, 0.65], [-0.55, -0.2]]], [K, 2, ring(-0.2, -0.25, 0.06)], [K, 2, ring(0.2, -0.25, 0.06)]],
  snowman: () => [[K, 1, ring(0, 0.5, 0.45)], [K, 1, ring(0, -0.25, 0.32)], [K, 1, ring(0, -0.75, 0.22)], ['#e67e22', 1, L(0, -0.72, 0.25, -0.68)], [K, 1, L(-0.3, -0.25, -0.75, -0.5)], [K, 1, L(0.3, -0.25, 0.75, -0.5)]],
  robot: () => [['#7a7a7a', 2, L(-0.4, -0.2, 0.4, -0.2, 0.4, 0.6, -0.4, 0.6, -0.4, -0.2)], ['#7a7a7a', 2, L(-0.3, -0.85, 0.3, -0.85, 0.3, -0.35, -0.3, -0.35, -0.3, -0.85)], ['#2980b9', 1, ring(-0.13, -0.62, 0.06)], ['#2980b9', 1, ring(0.13, -0.62, 0.06)],
    [K, 1, L(0, -0.85, 0, -1)], [K, 1, L(-0.4, 0, -0.7, 0.3)], [K, 1, L(0.4, 0, 0.7, 0.3)], [K, 1, L(-0.2, 0.6, -0.2, 0.95)], [K, 1, L(0.2, 0.6, 0.2, 0.95)]],
  pizza: () => [['#e67e22', 2, L(-0.7, -0.6, 0.7, -0.6, 0, 0.9, -0.7, -0.6)], ['#c0392b', 2, ring(-0.15, -0.25, 0.1)], ['#c0392b', 2, ring(0.2, -0.3, 0.1)], ['#c0392b', 2, ring(0, 0.2, 0.08)]],
  icecream: () => [['#e67e22', 2, L(-0.4, -0.1, 0, 0.95, 0.4, -0.1)], ['#ff7ab6', 3, ring(0, -0.35, 0.42, 0.32)]],
  rocket: () => [['#c0392b', 2, [...ring(0, -0.3, 0.28, 0.6, Math.PI, TAU), [0.28, 0.5], [-0.28, 0.5], [-0.28, -0.3]]], ['#2980b9', 1, ring(0, -0.25, 0.1)], ['#e67e22', 2, L(-0.15, 0.6, 0, 0.95, 0.15, 0.6)], [K, 1, L(-0.28, 0.2, -0.55, 0.55, -0.28, 0.5)], [K, 1, L(0.28, 0.2, 0.55, 0.55, 0.28, 0.5)]],
  crown: () => [['#f1c40f', 2, L(-0.7, 0.4, -0.7, -0.4, -0.35, 0, 0, -0.55, 0.35, 0, 0.7, -0.4, 0.7, 0.4, -0.7, 0.4)]],
  phone: () => [[K, 2, L(-0.3, -0.8, 0.3, -0.8, 0.3, 0.8, -0.3, 0.8, -0.3, -0.8)], ['#2980b9', 1, L(-0.2, -0.6, 0.2, -0.6, 0.2, 0.5, -0.2, 0.5, -0.2, -0.6)], [K, 1, ring(0, 0.65, 0.05)]],
  wave: () => [['#2980b9', 2, Array.from({ length: 21 }, (_, i) => [-0.95 + i * 0.095, Math.sin(i * 0.9) * 0.15 + 0.3])], ['#2980b9', 2, Array.from({ length: 21 }, (_, i) => [-0.95 + i * 0.095, Math.sin(i * 0.9 + 1) * 0.15 + 0.65])]],
  drum: () => [['#c0392b', 2, ring(0, -0.3, 0.6, 0.2)], ['#c0392b', 2, L(-0.6, -0.3, -0.6, 0.6)], ['#c0392b', 2, L(0.6, -0.3, 0.6, 0.6)], ['#c0392b', 2, ring(0, 0.6, 0.6, 0.2, 0, Math.PI)], ['#8b5a2b', 1, L(-0.2, -0.45, -0.6, -0.95)], ['#8b5a2b', 1, L(0.2, -0.45, 0.6, -0.95)]],
  cloud: () => [['#7a7a7a', 2, [...ring(-0.4, 0.1, 0.32, 0.3, Math.PI / 2, Math.PI * 1.6), ...ring(0, -0.15, 0.4, 0.38, Math.PI, TAU), ...ring(0.42, 0.1, 0.3, 0.3, Math.PI * 1.4, TAU + Math.PI / 2), [-0.4, 0.4]]]],
};

// words in a phrase -> the doodle to draw, and the word a bot uses when it guesses that doodle
const WORDS = {
  person: ['grandma', 'teacher', 'wizard', 'pirate', 'baby', 'superhero', 'zombie', 'vampire', 'mermaid', 'prince', 'alien', 'man', 'woman', 'boy', 'girl', 'kid', 'king', 'queen', 'president', 'person', 'lola', 'lolo', 'tita'],
  cat: ['cat', 'kitten', 'lion', 'tiger'], dog: ['dog', 'puppy', 'bear', 'monkey'],
  animal: ['cow', 'giraffe', 'carabao', 'elephant', 'horse', 'goat', 'pig', 'dragon', 'turtle', 'snail', 'frog'],
  fish: ['fish', 'shark', 'octopus', 'whale'], bird: ['chicken', 'duck', 'penguin', 'bird', 'owl', 'parrot'],
  sun: ['sun', 'desert', 'beach', 'summer'], moon: ['moon', 'night', 'dark', 'mars'], star: ['star', 'stars', 'famous', 'fashion'],
  heart: ['love', 'kiss', 'date', 'heart'], house: ['house', 'home', 'class', 'school', 'gym', 'bar', 'booth'], tree: ['tree', 'forest', 'jungle'],
  car: ['car', 'bus', 'jeepney', 'traffic', 'taxi', 'truck', 'race'], bike: ['bicycle', 'bike', 'skateboard', 'stilts', 'trampoline'],
  ghost: ['ghost', 'spirit'], snowman: ['snowman', 'snow'], robot: ['robot'], pizza: ['pizza', 'marshmallows', 'halo-halo'],
  icecream: ['ice cream', 'icecream', 'ice'], rocket: ['rocket', 'flying', 'space'], crown: ['crown', 'king', 'prince'],
  phone: ['phone', 'homework', 'laundry', 'meeting'], wave: ['road', 'river', 'sea', 'water'], drum: ['drums', 'drum', 'karaoke', 'music'],
  cloud: ['cloud', 'sky', 'rain', 'throat', 'haircut', 'dentist', 'teacup'],
};
// what a bot calls a doodle when it guesses
const NOUN = { person: ['a man', 'a lady', 'a kid', 'a stick man'], cat: ['a cat'], dog: ['a dog'], animal: ['a cow', 'a horse', 'an animal'], fish: ['a fish'], bird: ['a bird', 'a chicken'],
  sun: ['the sun'], moon: ['the moon', 'a banana'], star: ['a star'], heart: ['love', 'a heart'], house: ['a house'], tree: ['a tree', 'broccoli'], car: ['a car'], bike: ['a bike'],
  ghost: ['a ghost'], snowman: ['a snowman'], robot: ['a robot'], pizza: ['pizza', 'a sandwich'], icecream: ['ice cream'], rocket: ['a rocket'], crown: ['a crown'], phone: ['a phone'],
  wave: ['the sea'], drum: ['a drum'], cloud: ['a cloud'] };

const pick = a => a[Math.floor(Math.random() * a.length)];
const has = (text, w) => new RegExp(`(^|[^a-z])${w.replace(/[-]/g, '\\-')}([^a-z]|$)`).test(text);

// the doodles a phrase calls for, in the order its words appear (at most 3)
function doodlesFor(text) {
  const t = String(text || '').toLowerCase(), found = [];
  for (const [shape, words] of Object.entries(WORDS)) for (const w of words) { const i = t.search(new RegExp(`(^|[^a-z])${w}`)); if (i >= 0 && has(t, w)) found.push([i, shape]); }
  const out = [...new Set(found.sort((a, b) => a[0] - b[0]).map(x => x[1]))].slice(0, 3);
  return out.length ? out : [pick(Object.keys(SHAPES))];
}
// stroke ops for the board: the doodles side by side, a bit wobbly, with a ground line
function drawOps(names, SIZES, W = 800, H = 600) {
  const n = names.length, box = Math.min(300, (W - 80) / n), ops = [], j = () => (Math.random() - 0.5) * box * 0.03;
  names.forEach((name, k) => {
    const cx = W / 2 + (k - (n - 1) / 2) * box * 1.05, cy = H / 2 - 10 + (k % 2 ? 30 : -10), s = box * 0.45 * (0.85 + Math.random() * 0.25);
    for (const [c, wi, pts] of (SHAPES[name] || SHAPES.star)()) {
      const p = [];
      for (const [x, y] of pts) p.push(Math.round(cx + x * s + j()), Math.round(cy + y * s + j()));
      ops.push({ t: 's', c, w: SIZES[wi], p });
    }
  });
  ops.push({ t: 's', c: '#7a7a7a', w: SIZES[0], p: [40, H - 70, W - 40, H - 72] });
  return ops;
}
// a bot's guess at a set of doodles: "a cat on the moon"
function guessFor(names) {
  const w = names.map(n => pick(NOUN[n] || ['something']));
  if (w.length === 1) return pick([w[0], w[0] + '?', 'a picture of ' + w[0].replace(/^(a|an|the) /, '')]);
  const link = () => pick([' and ', ' with ', ' on ', ' next to ', ' chasing ', ' riding ']);
  return w.reduce((a, b) => a + link() + b);
}
module.exports = { SHAPES, doodlesFor, drawOps, guessFor, WORDS };
