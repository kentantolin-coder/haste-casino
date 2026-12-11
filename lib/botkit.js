// Bots for the games that don't have their own (Party Royale and Liar's Dice do): Quiz Battle, Hero Dash,
// Bingo Hall, Sketch Clash, the talk-and-vote games and the team games. The host adds them in the lobby.
// Each game gets a "brain": every server tick it looks at the game the way a player would and, after a
// human-like pause, does what a player would do through the game's own actions.
// Bots never go into the Hall of Fame (the server drops them from results before ranking).
const crypto = require('crypto');
const { SKILL, NAMES } = require('./royale-bots');

const rnd = (a, b) => a + Math.random() * (b - a);
const pickOne = list => list[crypto.randomInt(list.length)];
const chance = p => Math.random() < p;

const BotMixin = {
  botList() { return Object.values(this.players).filter(p => p.bot); },
  botsEditable() { return ['lobby', 'final', 'results'].includes(this.phase) && !(this.inSeries && this.inSeries() && this.phase !== 'lobby'); },
  addBots(n) {
    if (this.botsAllowed === false) return "Bots can't play this game";
    if (!this.botsEditable()) return 'Add bots between games';
    n = Math.max(1, Math.min(29, Math.floor(Number(n) || 1)));
    const used = new Set(Object.values(this.players).map(p => p.name));
    let added = 0;
    for (let i = 0; i < n; i++) {
      const pool = NAMES.filter(x => !used.has('🤖 ' + x));
      const name = '🤖 ' + (pool.length ? pickOne(pool) : 'Bot ' + (this.botList().length + 1));
      const id = 'bot:' + crypto.randomBytes(6).toString('hex');
      if (this.join(id, name)) break; // room full
      used.add(name);
      this.players[id].bot = { skill: SKILL[this.botSkill || 'normal'] };
      added++;
    }
    return added ? null : 'This room is full';
  },
  removeBots() {
    if (!this.botsEditable()) return 'Remove bots between games';
    for (const p of this.botList()) { delete this.players[p.id]; if (this.teams) this.teams.remove(p.id); }
    if (this.roster) this.roster = this.roster.filter(id => this.players[id]);
    return null;
  },
  setBotSkill(level) {
    if (!SKILL[level]) return null;
    this.botSkill = level;
    for (const p of this.botList()) p.bot.skill = SKILL[level];
    return null;
  },
  botsInfo() {
    const max = (this.settings && this.settings.maxPlayers) || (this.mode && this.mode.max) || 30;
    return { n: this.botList().length, skill: this.botSkill || 'normal', max, room: Object.keys(this.players).length, allowed: this.botsAllowed !== false, editable: this.botsEditable() };
  },
  // results without bots, for the Hall of Fame
  rankedResult() {
    const r = this.result;
    if (!r) return null;
    const human = id => this.players[id] ? !this.players[id].bot : !String(id).startsWith('bot:');
    return { ...r, standings: r.standings.filter(s => human(s.id)), winners: r.winners.filter(human) };
  },
  // Each bot waits a human-like moment after something new appears, then acts once for it.
  // key: what the bot is reacting to; delay: [min, max] ms; fn: the action (returns true if it changed the game)
  botOnce(b, key, delay, fn) {
    const m = b.bot, now = this.clock();
    if (m.key !== key) { m.key = key; m.at = now + rnd(delay[0], delay[1]) * (1.25 - m.skill * 0.5); m.done = false; }
    if (m.done || now < m.at) return false;
    m.done = true;
    return !!fn();
  },
  runBots() {
    if (!this.brain) return false;
    let changed = false;
    for (const b of this.botList()) { try { if (this.brain(b)) changed = true; } catch (e) { /* a bot must never break a game */ } }
    return changed;
  },
};

// Adds bots to a game class: the mixin, plus running the brain on every tick.
function installBots(Cls, brain) {
  for (const [k, v] of Object.entries(BotMixin)) if (!Object.prototype.hasOwnProperty.call(Cls.prototype, k)) Cls.prototype[k] = v;
  Cls.prototype.brain = brain;
  const tick = Cls.prototype.tick;
  Cls.prototype.tick = function () { const a = this.runBots(); const b = tick.call(this); return a || b; };
}

// Words bots fall back on when they have to type something.
const FILLER = ['pizza', 'banana', 'coffee', 'chicken', 'rice', 'money', 'sleep', 'mango', 'beach', 'cat', 'dog', 'karaoke', 'jeepney', 'rain', 'adobo', 'phone', 'music', 'love'];
const CAPTIONS = ['When the Wi-Fi drops mid-game', 'Me pretending to work on Monday', 'POV: payday is still 2 weeks away', 'Tita asking when I will get married',
  'This is fine. Everything is fine.', 'Nobody: … Absolutely nobody: … Me:', 'When you smell lechon at the party', 'Running late but make it fashion',
  "Mom said it's my turn on the Xbox", 'Plot twist: it was the cat all along', 'Me after one sip of coffee', 'When the group chat goes quiet after your joke',
  'Live footage of my brain during exams', 'That moment you hear "free food"', 'Brownout, but the vibes are immaculate', 'Trying to adult like'];
const ANSWERS = ['Pizza, every single day', 'I once sang karaoke for 6 hours', 'Probably a pirate', 'My lola, no question', 'Sleeping in on a Sunday',
  'Being on time, honestly', 'Adobo with extra rice', 'Sweet spaghetti at every party', 'Learning to dance', 'Getting lost in a mall',
  'A tiny house by the beach', 'Spiders. Big ones.', 'I cried at a cartoon last week', 'Free food', 'Becoming a chef', 'A very lazy cat'];

module.exports = { BotMixin, installBots, rnd, pickOne, chance, FILLER, CAPTIONS, ANSWERS, SKILL };
