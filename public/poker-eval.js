/* Hand evaluator shared by the server (require) and the browser (window.PokerEval). */
(function (root) {
const RANK_CHARS = '23456789TJQKA';
const HAND_NAMES = ['High Card', 'Pair', 'Two Pair', 'Three of a Kind', 'Straight',
  'Flush', 'Full House', 'Four of a Kind', 'Straight Flush'];

const rankVal = c => RANK_CHARS.indexOf(c[0]) + 2;

// Score a 5-card hand -> array, compare lexicographically.
function score5(cards) {
  const ranks = cards.map(rankVal).sort((a, b) => b - a);
  const flush = cards.every(c => c[1] === cards[0][1]);
  const uniq = [...new Set(ranks)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (ranks[0] - ranks[4] === 4) straightHigh = ranks[0];
    else if (ranks[0] === 14 && ranks[1] === 5) straightHigh = 5; // wheel
  }
  const counts = {};
  for (const r of ranks) counts[r] = (counts[r] || 0) + 1;
  const groups = Object.entries(counts).map(([r, n]) => [n, +r])
    .sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const byGroup = groups.map(g => g[1]);
  if (straightHigh && flush) return [8, straightHigh];
  if (groups[0][0] === 4) return [7, ...byGroup];
  if (groups[0][0] === 3 && groups[1][0] === 2) return [6, ...byGroup];
  if (flush) return [5, ...ranks];
  if (straightHigh) return [4, straightHigh];
  if (groups[0][0] === 3) return [3, ...byGroup];
  if (groups[0][0] === 2 && groups[1][0] === 2) return [2, ...byGroup];
  if (groups[0][0] === 2) return [1, ...byGroup];
  return [0, ...ranks];
}

function cmp(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Best 5 of 7 (or fewer) cards.
function bestHand(cards) {
  let best = null, bestCards = null;
  const n = cards.length;
  const pick = (start, chosen) => {
    if (chosen.length === 5) {
      const s = score5(chosen);
      if (!best || cmp(s, best) > 0) { best = s; bestCards = chosen.slice(); }
      return;
    }
    for (let i = start; i < n; i++) { chosen.push(cards[i]); pick(i + 1, chosen); chosen.pop(); }
  };
  pick(0, []);
  return { score: best, cards: bestCards, name: HAND_NAMES[best[0]] };
}

  const api = { RANK_CHARS, HAND_NAMES, score5, cmp, bestHand };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PokerEval = api;
})(typeof self !== 'undefined' ? self : this);
