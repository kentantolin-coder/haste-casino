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
      const r = this.players[d.id] || (this.players[d.id] = {
        id: d.id, name: d.name, mmr: START, rounds: 0, wins: 0, net: 0, best: 0, games: {}
      });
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

module.exports = { Rankings, TIERS, tierFor, START };
