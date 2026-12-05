# ⚡ Haste Casino

Private No-Limit Texas Hold'em for you and your friends. Create a table, send the link, play.
Play chips only. There is no real money anywhere in the app.

## Features
- 2–9 players per table with real-time sync (Socket.IO)
- Full NLH rules: blinds, min-raise rules, short all-ins, side pots, split pots, heads-up button rules
- Animated dealing, 3D card flips, chips flying to the pot and to the winner, winning-hand highlight
- Synthesised sound effects (no audio files), with a mute toggle
- Turn timer ring; auto check/fold when time runs out; players who miss turns are sat out
- Pre-actions (Check/Fold, Check, Call any), bet presets (⅓, ½, ¾, pot, all-in), pot-odds helper
- Chat, speech bubbles above seats, and emoji reactions
- Ledger (buy-ins, cash-outs, net), rebuys, sit out, leave seat
- Host controls: start/pause, blinds, turn timer, adjust stacks, remove players
- Table colours, four-colour deck, keyboard shortcuts (F / C or Space / R, ↑ ↓ to size bets)
- Works on phones

## Run it locally
```bash
npm install
npm start
```
Open http://localhost:3000.

## Put it online (Render)
1. Push this folder to a GitHub repo.
2. On render.com, click **New → Web Service** and pick the repo.
3. Set **Build Command** to `npm install` and **Start Command** to `npm start`. Instance type **Free** works.
4. Deploy, then share `https://<your-service>.onrender.com`.

Free instances sleep after ~15 minutes idle (the first visit then takes ~50 s), and tables are kept
in memory, so a restart or redeploy clears them.

## Tests
```bash
npm test
```
Runs the hand-evaluator tests, 200 random simulated tables that check no chips are created or lost, plus side-pot and spectator checks.

## Files
- `game.js`: poker engine (rules, betting, side pots; timers stored as deadlines and run by `tick()`)
- `public/poker-eval.js`: hand evaluator
- `server.js`: Express and Socket.IO server, rooms, host controls, timer loop
- `public/`: lobby (`index.html`), table (`table.html`, `table.js`) and styles (`style.css`)
