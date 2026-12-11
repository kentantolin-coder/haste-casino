// Teams for party games: duos, trios or squads of 4. Teams are shuffled when the game starts,
// or players pick their own in the lobby. Used by the team games and the team modes of existing games.
const crypto = require('crypto');

const TEAM_NAMES = ['Halo-Halo', 'Tarsier', 'Jeepney', 'Mango', 'Carabao', 'Adobo', 'Sampaguita', 'Kalamansi', 'Lechon', 'Ube',
  'Taho', 'Bangus', 'Narra', 'Pawikan', 'Balut'];
const TEAM_COLORS = ['#e0503d', '#2f6fc0', '#2fae6a', '#e9b44c', '#9b5fe0', '#ff7ab6', '#16a085', '#ff9f1c', '#2de2e6', '#8b5a2b',
  '#c0392b', '#7f8c8d', '#6c5ce7', '#00b894', '#fd79a8'];
const TEAM_EMOJI = ['🍧', '🐒', '🚙', '🥭', '🐃', '🍲', '🌼', '🍋', '🐖', '🍠', '🥛', '🐟', '🌳', '🐢', '🥚'];
const MAX_TEAMS = 15;
const shuffle = arr => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const cleanName = s => String(s == null ? '' : s).replace(/[^\p{L}\p{N} '&!.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 18);

class Teams {
  constructor({ on = false, size = 2 } = {}) {
    this.on = on;           // team mode switched on (always on for team-only games)
    this.size = size;       // players per team: 2, 3 or 4
    this.mode = 'shuffle';  // shuffle | pick
    this.picks = {};        // pick mode: player id -> team index chosen in the lobby
    this.names = {};        // team index -> custom name
    this.list = [];         // formed teams: [{ i, name, color, emoji, members: [ids] }]
    this.of = {};           // player id -> team index
  }
  settings({ on, size, mode } = {}) {
    if (on != null) this.on = on === true || on === 'true';
    if ([2, 3, 4].includes(Number(size))) this.size = Number(size);
    if (mode === 'shuffle' || mode === 'pick') this.mode = mode;
  }
  slots(n) { return Math.max(2, Math.min(MAX_TEAMS, Math.floor(n / this.size) || 1)); }
  teamName(i) { return this.names[i] || `Team ${TEAM_NAMES[i]}`; }
  // a player picks a team in the lobby (pick mode); full teams are refused
  pick(id, i, n) {
    i = Math.floor(Number(i));
    if (!(i >= 0 && i < this.slots(Math.max(n, this.size * 2)))) return null;
    const count = Object.entries(this.picks).filter(([p, t]) => t === i && p !== id).length;
    if (count >= this.size) return 'That team is full';
    this.picks[id] = i;
    return null;
  }
  rename(id, name) {
    const i = this.on && this.list.length ? this.of[id] : this.picks[id];
    if (i == null) return 'Join a team first';
    const n = cleanName(name);
    if (n.length < 2) return 'Pick a longer team name';
    this.names[i] = n;
    for (const t of this.list) if (t.i === i) t.name = n;
    return null;
  }
  // Makes the teams for a game. Every team gets at least 2 players; leftovers join the smallest teams.
  form(ids) {
    const n = ids.length, k = this.slots(n);
    const buckets = Array.from({ length: k }, () => []);
    let rest = shuffle(ids);
    if (this.mode === 'pick') {
      for (const id of rest) { const t = this.picks[id]; if (t != null && t < k && buckets[t].length < this.size) buckets[t].push(id); }
      rest = rest.filter(id => !buckets.some(b => b.includes(id)));
    }
    // fill teams up to the size, then spread whoever is left
    for (const id of rest) {
      const open = buckets.filter(b => b.length < this.size);
      const pool = open.length ? open : buckets;
      pool.sort((a, b) => a.length - b.length)[0].push(id);
    }
    // a team of one is merged into the smallest other team
    for (const b of buckets) if (b.length === 1) { const other = buckets.filter(x => x !== b && x.length).sort((x, y) => x.length - y.length)[0]; if (other) other.push(b.pop()); }
    this.list = buckets.map((members, i) => ({ i, name: this.teamName(i), color: TEAM_COLORS[i], emoji: TEAM_EMOJI[i], members })).filter(t => t.members.length);
    this.of = {};
    for (const t of this.list) for (const id of t.members) this.of[id] = t.i;
    return this.list;
  }
  // someone who joins mid-game goes into the smallest team
  add(id) {
    if (!this.list.length || this.of[id] != null) return;
    const t = [...this.list].sort((a, b) => a.members.length - b.members.length)[0];
    t.members.push(id); this.of[id] = t.i;
  }
  remove(id) {
    const i = this.of[id];
    delete this.picks[id];
    if (i == null) return;
    const t = this.list.find(x => x.i === i);
    if (t) t.members = t.members.filter(x => x !== id);
    delete this.of[id];
  }
  team(id) { const i = this.of[id]; return i == null ? null : this.list.find(t => t.i === i) || null; }
  mates(id) { const t = this.team(id); return t ? t.members : [id]; }
  // A result per team, turned into one row per player for the Hall of Fame: every member shares the team's place.
  // rows: [{ team, score }] already sorted best first
  playerResult(gameId, rows, names, extra = {}) {
    rows.forEach((r, k) => { r.place = k && r.score === rows[k - 1].score ? rows[k - 1].place : k + 1; });
    const standings = rows.flatMap(r => r.team.members.map(id => ({ id, name: names(id), score: r.score, place: r.place, team: r.team.i })));
    const winners = rows.length && rows[0].score > 0 ? rows.filter(r => r.place === 1).flatMap(r => r.team.members) : [];
    return { id: gameId, standings, winners, teams: rows.map(r => ({ i: r.team.i, name: r.team.name, color: r.team.color, emoji: r.team.emoji, score: r.score, place: r.place, members: [...r.team.members] })), ...extra };
  }
  // what every page shows: the lobby picker before the game, the teams during it
  // lobby: show the picker even when last game's teams are still formed
  view(P, names, me, n, lobby = false) {
    const v = { on: this.on, size: this.size, mode: this.mode };
    if (!this.on) return v;
    if (this.list.length && !lobby) {
      v.list = this.list.map(t => ({ i: t.i, name: t.name, color: t.color, emoji: t.emoji, members: t.members.map(P), names: t.members.map(names) }));
      v.mine = this.of[me] ?? null;
    } else {
      const k = this.slots(Math.max(n, this.size * 2));
      v.slots = Array.from({ length: k }, (_, i) => {
        const members = Object.keys(this.picks).filter(id => this.picks[id] === i);
        return { i, name: this.teamName(i), color: TEAM_COLORS[i], emoji: TEAM_EMOJI[i], members: members.map(P), names: members.map(names) };
      });
      v.mine = this.picks[me] ?? null;
    }
    return v;
  }
  reset() { this.list = []; this.of = {}; }
  // Team score from members' scores: the average (so a bigger team has no edge) or the total.
  scores(score, how = 'avg') {
    const out = {};
    for (const t of this.list) {
      const xs = t.members.map(score).filter(x => x != null);
      const sum = xs.reduce((a, b) => a + b, 0);
      out[t.i] = how === 'sum' ? sum : xs.length ? Math.round(sum / xs.length) : 0;
    }
    return out;
  }
}

// The host and lobby controls shared by the team modes of existing games (Quiz, Hero Dash, Sketch, Royale).
// The game needs: this.teams, this.phase, and canEditTeams() / teamCount().
const TeamModeMixin = {
  setTeams(st = {}) {
    if (!this.canEditTeams()) return 'Change teams when this game ends';
    this.teams.settings(st);
    return null;
  },
  teamPick(id, i) {
    if (!this.canEditTeams()) return 'Teams are set for this game';
    if (!this.teams.on) return null;
    return this.teams.pick(id, i, this.teamCount());
  },
  teamRename(id, name) { return this.teams.on ? this.teams.rename(id, name) : null; },
  teamsView(id, names) {
    return this.teams.view(x => this.pub(x), names, id, this.teamCount(), this.canEditTeams());
  },
};

module.exports = { Teams, TeamModeMixin, TEAM_NAMES, TEAM_COLORS, TEAM_EMOJI, MAX_TEAMS };
