// Player ranking across all games. Each settled round moves a player's rating (MMR) by
// their result measured in table units (big blinds / minimum bets), capped per round.
// Saved to a JSON file; on hosts without a persistent disk it resets on restart.
const fs = require('fs');
const path = require('path');

const START = 1000;
const TIERS = [
  { name: 'Recruit', min: 0, color: '#8a7560' },
  { name: 'Squire', min: 900, color: '#9aa7b4' },
  { name: 'Knight', min: 1000, color: '#5fa8d3' },
  { name: 'Warden', min: 1150, color: '#4cc38a' },
  { name: 'Champion', min: 1300, color: '#e0b04a' },
  { name: 'Warlord', min: 1500, color: '#e0603a' },
  { name: 'Mythic', min: 1750, color: '#b06cff' },
  { name: 'Eternal', min: 2000, color: '#ff4fa3' }
];

// Quiz titles come from quiz wins.
const QUIZ_TITLES = [
  { name: 'Novice', min: 0, color: '#8a7560' },
  { name: 'Apprentice', min: 1, color: '#9aa7b4' },
  { name: 'Scholar', min: 3, color: '#5fa8d3' },
  { name: 'Sage', min: 6, color: '#4cc38a' },
  { name: 'Mastermind', min: 10, color: '#e0b04a' },
  { name: 'Oracle', min: 15, color: '#b06cff' },
  { name: 'Grand Oracle', min: 25, color: '#ff4fa3' }
];
// Hero Dash titles, also from wins.
const RACE_TITLES = [
  { name: 'Rookie', min: 0, color: '#8a7560' },
  { name: 'Trotter', min: 1, color: '#9aa7b4' },
  { name: 'Galloper', min: 3, color: '#5fa8d3' },
  { name: 'Sprinter', min: 6, color: '#4cc38a' },
  { name: 'Speedster', min: 10, color: '#e0b04a' },
  { name: 'Thunderhoof', min: 15, color: '#e0603a' },
  { name: 'Legend of the Track', min: 25, color: '#ff4fa3' }
];
// Bingo Hall titles, from wins.
const BINGO_TITLES = [
  { name: 'Dauber', min: 0, color: '#8a7560' },
  { name: 'Lucky Dauber', min: 1, color: '#9aa7b4' },
  { name: 'Card Shark', min: 3, color: '#5fa8d3' },
  { name: 'Number Hunter', min: 6, color: '#4cc38a' },
  { name: 'Bingo Boss', min: 10, color: '#e0b04a' },
  { name: 'Jackpot Royal', min: 15, color: '#e0603a' },
  { name: 'Bingo Legend', min: 25, color: '#ff4fa3' }
];
// Sketch Clash titles, from wins.
const SKETCH_TITLES = [
  { name: 'Doodler', min: 0, color: '#8a7560' },
  { name: 'Sketcher', min: 1, color: '#9aa7b4' },
  { name: 'Illustrator', min: 3, color: '#5fa8d3' },
  { name: 'Artist', min: 6, color: '#4cc38a' },
  { name: 'Painter Royal', min: 10, color: '#e0b04a' },
  { name: 'Visionary', min: 15, color: '#e0603a' },
  { name: 'Grand Master', min: 25, color: '#ff4fa3' }
];
// Party Royale titles, from crowns won.
const ROYALE_TITLES = [
  { name: 'Stumbler', min: 0, color: '#8a7560' },
  { name: 'Survivor', min: 1, color: '#9aa7b4' },
  { name: 'Contender', min: 3, color: '#5fa8d3' },
  { name: 'Finalist', min: 6, color: '#4cc38a' },
  { name: 'Crown Chaser', min: 10, color: '#e0b04a' },
  { name: 'Royale Champion', min: 15, color: '#e0603a' },
  { name: 'Last One Standing', min: 25, color: '#ff4fa3' }
];
// Titles for the talk-and-vote games and Liar's Dice, from wins.
const ladder = names => names.map((name, i) => ({ name, min: [0, 1, 3, 6, 10, 15, 25][i], color: ['#8a7560', '#9aa7b4', '#5fa8d3', '#4cc38a', '#e0b04a', '#e0603a', '#ff4fa3'][i] }));
const PARLOR_TITLES = {
  oddone: ladder(['Suspect', 'Witness', 'Sleuth', 'Detective', 'Inspector', 'Mastermind', 'Phantom']),
  telephone: ladder(['Scribbler', 'Messenger', 'Storyteller', 'Gossip', 'Town Crier', 'Legend Maker', 'Myth Weaver']),
  fib: ladder(['Fibber', 'Storyteller', 'Smooth Talker', 'Con Artist', 'Silver Tongue', 'Grand Bluffer', 'Truth Bender']),
  caption: ladder(['Giggler', 'Jokester', 'Wisecracker', 'Comedian', 'Headliner', 'Roast Master', 'Comedy Legend']),
  hive: ladder(['Drone', 'Worker Bee', 'Forager', 'Swarm Mind', 'Hive Keeper', 'Queen Bee', 'Overmind']),
  whosaid: ladder(['Newcomer', 'Listener', 'Mind Reader', 'People Person', 'Best Friend', 'Soul Reader', 'Know-It-All']),
  dice: ladder(['Roller', 'Shaker', 'Bluffer', 'Cup Master', 'High Roller', 'Dice Shark', 'Liar King']),
  cluelink: ladder(['Linker', 'Hint Giver', 'Wordsmith', 'Clue Master', 'Mind Linker', 'Word Wizard', 'Telepath']),
  twinminds: ladder(['Stranger', 'Buddy', 'Best Friend', 'Soulmate', 'Twin', 'Hive Twin', 'One Mind']),
  splitclues: ladder(['Lockpick', 'Codebreaker', 'Safecracker', 'Vault Raider', 'Cipher Ace', 'Master Thief', 'Enigma']),
  triviarace: ladder(['Passenger', 'Driver', 'Racer', 'Pit Boss', 'Champion Driver', 'Speed Brain', 'Grand Prix Legend']),
  coil: ladder(['Wiggler', 'Slinker', 'Coiler', 'Constrictor', 'Serpent', 'Great Wyrm', 'World Eater']),
  // Better Together titles go by stars (best per level, 3 a level), not wins
  coop: ladder(['Stranger', 'Pal', 'Partner', 'Sidekick', 'Dynamic Duo', 'Soul Partners', 'Better Together']).map((t, i) => ({ ...t, min: [0, 3, 10, 18, 28, 38, 45][i] })),
};
const LADDERS = { quiz: QUIZ_TITLES, race: RACE_TITLES, bingo: BINGO_TITLES, sketch: SKETCH_TITLES, royale: ROYALE_TITLES, ...PARLOR_TITLES };
// a player's Better Together stars: the best on each level, added up
const coopStars = q => (q && q.lv ? Object.values(q.lv).reduce((a, b) => a + (b.stars || 0), 0) : 0);
function titleFor(kind, wins) {
  const L = LADDERS[kind];
  let i = 0;
  while (i < L.length - 1 && wins >= L[i + 1].min) i++;
  const next = L[i + 1];
  return { title: L[i].name, titleIndex: i, color: L[i].color, nextTitle: next ? next.name : null, winsToNext: next ? next.min - wins : 0 };
}
const quizTitleFor = wins => titleFor('quiz', wins);

function tierFor(mmr) {
  let i = 0;
  while (i < TIERS.length - 1 && mmr >= TIERS[i + 1].min) i++;
  const t = TIERS[i], next = TIERS[i + 1];
  const span = next ? next.min - t.min : 250;
  const stars = Math.max(1, Math.min(5, 1 + Math.floor(((mmr - t.min) / span) * 5)));
  return { tier: t.name, tierIndex: i, color: t.color, stars };
}

class Rankings {
  constructor(file) {
    this.file = file;
    this.players = {};
    this.lastChanges = new Map(); // gameId -> { round, changes: { playerId: mmrDelta } }
    try { this.players = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
    this.saveTimer = null;
  }

  get(id) { return this.players[id] || null; }

  badge(id) {
    const r = this.players[id];
    const mmr = r ? r.mmr : START;
    return { mmr, rounds: r ? r.rounds : 0, ...tierFor(mmr) };
  }

  // settled = { id, unit, deltas: [{ id, name, delta }] }
  apply(gameId, gameType, settled) {
    const changes = {};
    for (const d of settled.deltas) {
      const r = this.record(d.id, d.name);
      const units = d.delta / Math.max(1, settled.unit);
      const change = Math.max(-30, Math.min(30, Math.round(units * 4)));
      r.name = d.name;
      r.mmr = Math.max(0, r.mmr + change);
      r.rounds++;
      if (d.delta > 0) r.wins++;
      r.net += d.delta;
      r.best = Math.max(r.best, d.delta);
      const gs = r.games[gameType] || (r.games[gameType] = { rounds: 0, net: 0 });
      gs.rounds++; gs.net += d.delta;
      r.updated = Date.now();
      changes[d.id] = change;
    }
    this.lastChanges.set(gameId, { round: settled.id, changes });
    this.scheduleSave();
    return changes;
  }

  record(id, name) {
    return this.players[id] || (this.players[id] = { id, name, mmr: START, rounds: 0, wins: 0, net: 0, best: 0, games: {} });
  }

  partyBadge(kind, id) {
    const q = this.players[id]?.[kind];
    if (kind === 'coop') { const st = coopStars(q); return { wins: q ? q.wins : 0, stars: st, games: q ? q.games : 0, ...titleFor('coop', st) }; }
    const wins = q ? q.wins : 0;
    return { wins, podiums: q ? q.podiums : 0, games: q ? q.games : 0, ...titleFor(kind, wins) };
  }
  quizBadge(id) { return this.partyBadge('quiz', id); }

  // result = { standings: [{ id, name, score, place, correct }], winners, played }
  // Only games with 2+ players count, so nobody can farm wins alone.
  applyQuiz(result) { return this.applyParty('quiz', result); }
  // Quiz and race results: wins, podiums and (for quizzes) points and accuracy.
  applyParty(kind, result) {
    if (!result || result.standings.length < 2 || !result.played) return null;
    const before = {};
    for (const s of result.standings) {
      const r = this.record(s.id, s.name);
      before[s.id] = kind === 'coop' ? titleFor(kind, coopStars(r.coop)).title : titleFor(kind, r[kind] ? r[kind].wins : 0).title;
      const q = r[kind] || (r[kind] = { games: 0, wins: 0, podiums: 0, points: 0, best: 0, correct: 0, answered: 0, bestTime: null });
      r.name = s.name;
      q.games++;
      if (result.winners.includes(s.id)) q.wins++;
      if (kind === 'quiz') {
        if (s.place <= 3 && s.score > 0) q.podiums++;
        q.points += s.score;
        q.best = Math.max(q.best, s.score);
        q.correct += s.correct;
        q.answered += result.played;
      } else if (kind === 'coop') { // Better Together: best time and stars per level, and the fastest full run
        q.clears = (q.clears || 0) + (s.levels || []).length;
        q.lv ||= {};
        for (const l of s.levels || []) {
          const lk = l.key != null ? l.key : l.i; // stored by each level's lasting key, so new levels don't shuffle records
          const b = q.lv[lk] || (q.lv[lk] = { ms: null, with: null, stars: 0 });
          if (b.ms == null || l.ms < b.ms) { b.ms = l.ms; b.with = s.partner || null; }
          b.stars = Math.max(b.stars, l.stars);
        }
        // a full run only compares with runs through the same levels
        if (s.time != null && (q.fullTime == null || q.fullLevels !== s.fullLevels || s.time < q.fullTime)) { q.fullTime = s.time; q.fullWith = s.partner || null; q.fullLevels = s.fullLevels || null; }
      } else if (kind !== 'race') { // bingo, sketch: a score per game
        if (s.place <= 3 && s.score > 0) q.podiums++;
        q.points += s.score;
        q.best = Math.max(q.best, s.score);
      } else {
        if (s.place <= 3 && s.time != null) q.podiums++;
        if (s.time != null && (q.bestTime == null || s.time < q.bestTime)) q.bestTime = s.time;
      }
      r.updated = Date.now();
    }
    this.scheduleSave();
    const promoted = {};
    for (const s of result.standings) { const t = kind === 'coop' ? titleFor(kind, coopStars(this.players[s.id].coop)).title : titleFor(kind, this.players[s.id][kind].wins).title; if (t !== before[s.id]) promoted[s.id] = t; }
    return promoted;
  }

  raceLeaderboard(limit = 100) {
    return Object.values(this.players)
      .filter(r => r.race && r.race.games > 0)
      .sort((a, b) => b.race.wins - a.race.wins || b.race.podiums - a.race.podiums || (a.race.bestTime ?? 1e12) - (b.race.bestTime ?? 1e12))
      .slice(0, limit)
      .map((r, i) => ({ place: i + 1, name: r.name, wins: r.race.wins, podiums: r.race.podiums, games: r.race.games,
        winRate: Math.round((r.race.wins / r.race.games) * 100), bestTime: r.race.bestTime, ...titleFor('race', r.race.wins) }));
  }

  // Better Together: the fastest full runs (each pair once, at its best time)
  coopLeaderboard(limit = 50, levels = null) {
    const seen = new Set(), out = [];
    const rows = Object.values(this.players).filter(r => r.coop && r.coop.fullTime != null && (levels == null || r.coop.fullLevels === levels)).sort((a, b) => a.coop.fullTime - b.coop.fullTime);
    for (const r of rows) {
      const key = [r.name, r.coop.fullWith || ''].sort().join('|') + '|' + r.coop.fullTime;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ place: out.length + 1, names: [r.name, r.coop.fullWith].filter(Boolean), time: r.coop.fullTime });
      if (out.length >= limit) break;
    }
    return out;
  }
  // the three fastest duos on each level
  coopLevelRecords(keys, per = 3) {
    return keys.map(i => {
      const seen = new Set(), out = [];
      const rows = Object.values(this.players).filter(r => r.coop && r.coop.lv && r.coop.lv[i] && r.coop.lv[i].ms != null).sort((a, b) => a.coop.lv[i].ms - b.coop.lv[i].ms);
      for (const r of rows) {
        const b = r.coop.lv[i], key = [r.name, b.with || ''].sort().join('|') + '|' + b.ms;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ names: [r.name, b.with].filter(Boolean), ms: b.ms });
        if (out.length >= per) break;
      }
      return out;
    });
  }
  // players by stars, then levels cleared, then race wins
  coopPlayers(limit = 100, levels = null) {
    return Object.values(this.players).filter(r => r.coop && (r.coop.clears || 0) > 0)
      .map(r => ({ r, st: coopStars(r.coop) }))
      .sort((a, b) => b.st - a.st || (b.r.coop.clears || 0) - (a.r.coop.clears || 0) || b.r.coop.wins - a.r.coop.wins || (a.r.coop.fullTime ?? 1e12) - (b.r.coop.fullTime ?? 1e12))
      .slice(0, limit)
      .map(({ r, st }, i) => ({ place: i + 1, name: r.name, stars: st, clears: r.coop.clears || 0, wins: r.coop.wins, games: r.coop.games, fullTime: levels == null || r.coop.fullLevels === levels ? r.coop.fullTime ?? null : null, ...titleFor('coop', st) }));
  }

  // Bingo and Sketch Clash boards: wins, then podiums, then points.
  partyLeaderboard(kind, limit = 100) {
    return Object.values(this.players)
      .filter(r => r[kind] && r[kind].games > 0)
      .sort((a, b) => b[kind].wins - a[kind].wins || b[kind].podiums - a[kind].podiums || b[kind].points - a[kind].points)
      .slice(0, limit)
      .map((r, i) => ({ place: i + 1, name: r.name, wins: r[kind].wins, podiums: r[kind].podiums, games: r[kind].games,
        winRate: Math.round((r[kind].wins / r[kind].games) * 100), best: r[kind].best, points: r[kind].points, ...titleFor(kind, r[kind].wins) }));
  }

  quizLeaderboard(limit = 100) {
    return Object.values(this.players)
      .filter(r => r.quiz && r.quiz.games > 0)
      .sort((a, b) => b.quiz.wins - a.quiz.wins || b.quiz.podiums - a.quiz.podiums || b.quiz.points - a.quiz.points)
      .slice(0, limit)
      .map((r, i) => ({
        place: i + 1, name: r.name, wins: r.quiz.wins, podiums: r.quiz.podiums, games: r.quiz.games,
        winRate: Math.round((r.quiz.wins / r.quiz.games) * 100), best: r.quiz.best, points: r.quiz.points,
        accuracy: r.quiz.answered ? Math.round((r.quiz.correct / r.quiz.answered) * 100) : 0, ...quizTitleFor(r.quiz.wins)
      }));
  }

  leaderboard(limit = 100) {
    return Object.values(this.players)
      .filter(r => r.rounds > 0)
      .sort((a, b) => b.mmr - a.mmr || b.rounds - a.rounds)
      .slice(0, limit)
      .map((r, i) => {
        const fav = Object.entries(r.games).sort((a, b) => b[1].rounds - a[1].rounds)[0];
        return {
          place: i + 1, name: r.name, mmr: r.mmr, rounds: r.rounds, winRate: Math.round((r.wins / r.rounds) * 100),
          net: r.net, best: r.best, favorite: fav ? fav[0] : null, ...tierFor(r.mmr)
        };
      });
  }

  scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.players));
        fs.renameSync(this.file + '.tmp', this.file);
      } catch (e) { console.error('Could not save rankings:', e.message); }
    }, 3000);
  }
}

module.exports = { PARLOR_TITLES, BINGO_TITLES, SKETCH_TITLES, ROYALE_TITLES, Rankings, TIERS, tierFor, START, QUIZ_TITLES, RACE_TITLES, quizTitleFor, titleFor };
