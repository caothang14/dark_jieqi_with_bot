# Cờ Tướng Úp (Jieqi / 揭棋)

A local Jieqi (face-down Chinese chess) board. Plain HTML/CSS/JS – no build step, no server. The UI is in Vietnamese.

## Running

Open `index.html` in a browser (double-clicking it is enough).

Engine tests (requires Node.js):

```bash
npm test
```

## Game modes

The tabs at the top of the panel:

- **Đấu với máy** (play vs computer): pick your side ("Bạn cầm": Red, Black or random) and the bot ("Máy", 2026-12-08): **Bot tính sâu** (`level-4-book`, **default**: Bot cải tiến + the rules from a Jieqi book, thinks longer in the endgame), **Bot cải tiến** (`level-4-full`, keeps its hidden pieces; provisional name), **Bot tham ăn** (`level-4-v16`, before step 19) or **Bot thử nghiệm** (`level-4-test`, Bot tính sâu + king danger + piece-square tables, experimental). The characteristics of each bot are listed in CLAUDE.md "Bots of Đấu với máy". All three use the battery-saving CPU budget per move. A different bot chosen mid-game applies at "Ván mới". When you play Black the board is rotated so your pieces are at the bottom. Changing side applies at the next "Ván mới" (New game), or immediately if no move has been played yet. The choice is remembered in the browser. (A difficulty selector existed in step 5 and was removed in step 11; the levels are still available in the "Tuỳ chỉnh" tab.)
- **Hai người** (two players): two humans on the same screen.
- **Tuỳ chỉnh** (custom): choose a Human or any bot for each side (e.g. bot vs bot).

### Difficulty levels (`bots/levels.js`)

All four are variants of the search bot (`level-1` … `level-4`):

| Level | Settings | |
|---|---|---|
| Dễ (Easy) | depth 1, `randomness=1.5` | often picks a weaker move (up to ~1.5 Pawns worse) |
| Vừa (Medium) | depth 2, `randomness=0.4` | occasionally picks a slightly weaker move |
| Khó (Hard) | full search, at most 0.5 s/move | |
| Rất khó (Very hard) | full search, ~4 s/move in the opening, ~3 s later | = the `search` bot, the strongest one |

`randomness`: every root move gets an exact score and the bot picks at random among the moves at most `randomness` below the best one (the closer to the best, the more likely). It never throws away a forced mate, and a large gain (e.g. a free Rook) is always taken.

Arena check that the levels are ordered (2 s/move cap):

| Match | Result |
|---|---|
| Vừa vs Dễ | 90% (+17 =2 −1, 20 games) |
| Khó vs Vừa | 95% (+19 =0 −1, 20 games) |
| Rất khó vs Khó | 58% (+7 =0 −5, 12 games – not yet significant, the gap is small) |

### Bots run in a Web Worker

Bots think in a Web Worker (`bots/worker.js`), so the page stays responsive while a bot is thinking. "Ván mới" (New game) or changing players while a bot is thinking stops the computation right away.

This also works when `index.html` is opened via `file://`: browsers block `new Worker('file.js')` there, so the worker is built from a Blob containing the source code of `engine.js`, `bots/registry.js` and every bot file (each file registers its factory function via `JieqiBots.module`, and `Function.prototype.toString` gives back its source). If a worker cannot be created, bots simply run on the main thread as before.

## Publishing (GitHub Pages)

The game is static files, so GitHub Pages serves it straight from the `main` branch. **Before committing an update, run `npm run bump`**: it sets a new version tag (`?v=YYYYMMDD-HHMM`) on every script in `index.html` (ui.js loads the bot files with the same tag). Without it, a browser can mix a new `index.html` with cached old `.js` files (GitHub Pages caches files for ~10 minutes) – on an iPhone this showed an empty board.

## Rules implemented

- Both Kings start face-up; each side's other 15 pieces start face-down on the standard squares.
- A face-down piece moves like the original piece of its square (face-down on a Rook square moves like a Rook; a hidden Advisor stays in the palace; a hidden Elephant does not cross the river).
- After it moves, the piece is revealed; its identity is drawn at random from that side's "bag" of remaining hidden pieces.
- A revealed Advisor/Elephant may move anywhere on the board (Advisor 1 step diagonally, Elephant 2 steps diagonally, still blocked by its "eye").
- Capturing a hidden piece reveals what it was.
- Flying-general rule, no moving into check, no legal moves = loss.
- Draw after 60 moves (120 plies) in a row with no capture and no reveal by either side (自然限着).
- Repetition follows the **Chinese rules** (see below).

### Repetition (Chinese rules – 中国象棋竞赛规则)

When a position occurs **for the 3rd time** (same piece placement, same side to move), the engine classifies each side's moves within the cycle:

| Move kind | Meaning |
|---|---|
| Check (将) | Gives check |
| Mate threat (杀) | If the opponent passed, there would be an immediate checkmate |
| Chase (捉) | Creates a new **profitable** capture: the target has no real defender (cannot be recaptured), or is worth more than the attacker (e.g. Horse/Cannon attacking a Rook even if the Rook is defended) |
| Idle (闲) | Every other move: offering a trade (兑), sacrificing, blocking, following… |

Not a chase: the King or a Pawn doing the attacking; attacking a Pawn that has not crossed the river; attacking a truly defended piece of equal value (= a trade offer).

**Violation (禁止着法)**: a side whose *every* move in the cycle is a check / mate threat / chase, with no idle move – this includes perpetual check (长将), perpetual mate threat (长杀), perpetual chase (长捉), and the alternating forms 一将一捉, 一将一杀, 一杀一捉 (Asian rules only forbid perpetual check and perpetual chase; Chinese rules also forbid the alternating forms).
**Allowed**: at least one idle move in between (一将一闲, 数将一闲, 一捉一闲…).

**Ruling – must deviate**: perpetual check is the most serious violation. The side with the more serious violation is the violator: any of its moves that would make the position occur for the 3rd time is **not allowed** (`getLegalMoves` filters it out, `makeMove` throws `Illegal move`) – it must play something else. If the violator has no other move, it **loses**. Equal violations or no violation → the 3rd occurrence is a **draw**. Example: one side checks perpetually while the other runs with its King but keeps a mate threat → the checking side must deviate.

In the UI: on the 2nd occurrence the violating side gets a warning; forbidden moves are marked with a red ✕ – click it to see why. The search bot understands these rules and avoids perpetual check/chase on its own when it is the violator (even before the move is outright forbidden). Forbidden moves and their reasons: `Jieqi.forbiddenMoves(state)`.

Configure when creating a game: `Jieqi.createGame({ rules: { repetition: 'chinese' | 'none', repetitionCount: 3, naturalLimit: 120 } })`. Analyse a repeated position: `Jieqi.repetitionStatus(state)`.

Simplifications compared with the full rules (may be added later): the exception "a capture that is immediately followed by being checkmated is not a chase" is not handled; a captured hidden piece is valued at 3; mate threats ignore hidden pieces.

## Clock

- Choose the time control under "Thời gian" (Time): untimed, 3+2, 5, 10, 10+5, 15+10, 30 minutes, or custom (minutes + seconds added per move).
- The clock starts after Red's first move. After each move the increment (if any) is added and the clock switches to the opponent.
- Running out of time loses. Under 10 seconds the clock turns red and shows tenths of a second.
- "Tạm dừng" (Pause, or the Space key) stops the clock and locks the board.
- Changing the time control mid-game takes effect from the next game.
- The clock logic lives in `clock.js` (class `ChessClock`) and can be reused by bots (e.g. for a bot to budget its thinking time).

## Ending a game

- **Resign** ("Chịu thua"): with 2 humans the side to move resigns; against a bot the human resigns. Requires confirmation.
- **Offer a draw** ("Cầu hoà"): with 2 humans the other side clicks Accept / Decline; against a bot the bot decides via its `acceptDraw` function (the greedy bot accepts when it is behind or level in material).
- **Reveal all hidden pieces** ("Lật hết quân úp"): shown after the game ends; pieces revealed this way get an orange outline. The engine provides `Jieqi.revealAll(state)`.

> If the rules you usually play differ (e.g. revealed Advisors/Elephants stay restricted), change `pseudoTargets` in `engine.js`.

## Structure

| File | Role |
|---|---|
| `engine.js` | Game rules, no DOM. Works in the browser (`window.Jieqi`) and in Node (`require('./engine')`) |
| `gamelog.js` | Game log (biên bản): format, parse and replay a game – used by the review feature |
| `clock.js` | Two-sided clock (increment per move, pause, save/restore on undo) |
| `ui.js` | Draws the board, handles clicks, move list; Human/bot selection for each side. No undo (removed 2026-11-16). Shows "Cập nhật: dd/mm/yyyy hh:mm" from the `?v=` version tag (`npm run bump`) |
| `bots/registry.js` | Bot registration + the shared interface (`JieqiBots`) |
| `bots/manifest.js` | List of bot files – **adding a bot only requires editing this file** |
| `bots/lib/common.js` | Shared helpers (simple piece values, random pick…) |
| `bots/lib/eval.js` | Position evaluation (phase-dependent piece values, mobility, check) |
| `bots/lib/opening.js` | Priority order for revealing hidden pieces |
| `bots/lib/fastpos.js`, `bots/lib/fastsearch.js` | Fast mutable position (Int8Array board, make/unmake) + the search bot's tree search on it – same results as the engine-state search, ~4–5× faster |
| `bots/random.js`, `bots/greedy.js`, `bots/eval1.js`, `bots/search.js` | Bots: random, greedy, 1-ply evaluation, multi-ply search |
| `bots/levels.js` | Difficulty levels for "Đấu với máy" (variants of the search bot) |
| `bots/worker.js` | Runs bots in a Web Worker (browser only) |
| `bots/index.js` | Loads every bot in Node |
| `arena/match.js` | Plays one bot-vs-bot game, replays a game from a record |
| `arena/arena.js` | Arena: runs many games in parallel, Elo statistics |
| `arena/bench.js` | Engine/bot benchmarks, perft to catch rule changes |
| `test/` | Tests for the rules (including repetition), bots, arena, worker source (`npm test`) |

## Engine API (for writing bots)

```js
const s0 = Jieqi.createGame({ seed: 123 });   // fixed seed => reproducible game
Jieqi.getLegalMoves(s)                         // [{from, to}], square = y*9 + x
Jieqi.makeMove(s, move)                        // returns a NEW state (immutable)
Jieqi.makeMove(s, move, { revealAs: 'R' })     // force the revealed piece to be a Rook (for expectimax)
Jieqi.makeMove(s, move, { captureAs: 'C' })    // force the captured hidden piece to be a Cannon
Jieqi.makeMove(s, move, { fast: true })        // skip legality/result checks, for fast search
Jieqi.revealProbabilities(s, 'b')              // { R: 0.2, C: 0.13, ... } reveal probabilities
Jieqi.revealAll(s)                             // reveal every hidden piece (only for viewing after the game)
Jieqi.isInCheck(s), s.result, s.turn, s.board, s.pools
```

Each piece: `{ side: 'r'|'b', type, hidden, role }`. `role` = the piece type of its starting square (how a hidden piece moves); `type` = the real piece, `null` while hidden.

Piece codes: K King (Tướng), A Advisor (Sĩ), E Elephant (Tượng), H Horse (Mã), R Rook (Xe), C Cannon (Pháo), P Pawn (Tốt).

## Writing a bot

1. Create `bots/<bot-name>.js`:

```js
JieqiBots.module(function (root) {             // the wrapper lets the bot also run in the Web Worker
  const { VALUE, materialDiff } = root.JieqiBots.lib.common;
  root.JieqiBots.register({
    id: 'my-bot',
    name: 'Bot của tôi',                        // display name (the UI is in Vietnamese)
    description: 'Mô tả ngắn, hiện trong UI',   // short description shown in the UI
    params: { depth: 2 },                       // default params, overridable
    chooseMove(state, J, ctx) {                 // may be async
      const moves = J.getLegalMoves(state);
      return { move: moves[0], info: { score: 0, depth: ctx.params.depth } };   // or just return moves[0]
    },
    acceptDraw(state, J, ctx) {                 // optional
      return materialDiff(state, J, ctx.side) < 0;
    },
  });
});
```

The factory must only use `root` (not variables from outside the function), because the worker rebuilds it from its source text. A bot file without the `JieqiBots.module` wrapper still works, but runs on the main thread (the UI freezes while it thinks).

2. Add `'<bot-name>.js'` to `bots/manifest.js`. The bot then shows up in the UI (Red/Black selectors) and in the arena.

The `ctx` a bot receives: `side`, `ply`, `params`, `random()` (seeded in the arena – do not use `Math.random`), `now()`, `timeBudgetMs`, `deadline`, `clock` (`{ myTimeMs, oppTimeMs, incrementMs }` or `null`), `history`. Details at the top of `bots/registry.js`.

**Several styles from one algorithm**: use variants instead of copying code.

```js
JieqiBots.variant('my-bot', { id: 'my-bot-endgame', name: 'Bot ưu tiên tàn cuộc', params: { endgameWeight: 2 } });
```

or pick one quickly when running the arena: `--a my-bot:depth=3,endgameWeight=2`.

**A bot service later on**: a bot only needs `chooseMove` to return a Promise, so a bot that calls a service is a small file:

```js
chooseMove: async (state, J, ctx) => {
  const res = await fetch('http://localhost:8000/move', { method: 'POST', body: JSON.stringify({ state, ctx: { side: ctx.side, timeBudgetMs: ctx.timeBudgetMs } }) });
  return res.json();   // { move: {from, to}, info }
}
```

The state is plain JSON and can be sent as is. The arena can call such bots too.

## Position evaluation (`bots/lib/eval.js`)

Score = **material** + **mobility** (0.02 × difference in number of moves) + **check** (±0.3). Win/loss = ±1000.

| Piece | Value |
|---|---|
| Pawn | -1 on its own palace centre (blocks the King – the opponent should not capture it), 1 before crossing the river, 2 after crossing, 0.5 when bottomed out (opponent's last rank) |
| Elephant | 1 |
| Advisor | 2; 3 when paired (2 Advisors diagonally adjacent, protecting each other) |
| Horse | 3 opening · 4 middlegame · 5 endgame |
| Cannon | 5 opening · 4 middlegame · 3 endgame |
| Rook | 9.5 opening · 9 middlegame · 10 endgame |
| Hidden piece | average over the reveal probabilities, each possibility scored as if revealed on its current square |

Game phase by the number of pieces left on the board / 32 (Kings and hidden pieces included): > 90% (≥ 29 pieces) opening, > 50% (17–28) middlegame, otherwise endgame.

Every coefficient can be overridden without touching the code:

```bash
npm run arena -- --a eval-1ply:R.endgame=11,mobility=0 --b eval-1ply
```

```js
JieqiBots.variant('eval-1ply', { id: 'tan-cuoc', name: 'Ưu tiên tàn cuộc', params: { 'H.endgame': 6, 'P.crossed': 2.5 } });
```

In the UI, tick "Hiện đánh giá thế cờ" (Show evaluation) to see the score (from Red's point of view), the game phase and each piece's value right on the board.

Bots using this function: `eval-1ply` (full) and `material-1ply` (material only). Both only look 1 ply ahead, so they are only on par with the greedy bot (~54%) – the evaluation only pays off with a multi-ply search (step 3).

## Search bot (`bots/search.js`)

Looks several moves ahead:

- **Alpha-beta (negamax)**: tries our moves, the opponent's replies…, and prunes branches that are certainly worse.
- **Chance nodes for reveals** (expectimax): a reveal move is scored as the probability-weighted average over every piece type it may turn out to be. **Star2**-style pruning: a cheap probe first gives an upper bound for each outcome (in quiescence this is simply the opponent's stand-pat score); if the weighted total is already worse than the best move, the move is dropped without a full search. The result is *exactly the same* as without probing (there is a test), with ~14× fewer nodes.
- Capturing a hidden piece does *not* split: the board after the capture is the same for every identity, and leaving the pool unchanged keeps the expected probabilities exact (`makeMove(..., { captureUnknown: true })`).
- **Quiescence**: at the depth limit, keep searching captures; when in check, consider every evasion (first 2 plies). Hidden pieces may only capture at the first ply, plus delta pruning.
- **Transposition table** (Zobrist hash, including the hidden pools): reuses results of positions already searched and tries the previous best move first.
- **Move ordering**: best move from the transposition table → captures (MVV-LVA) → killer moves → history.
- **LMR**: later quiet moves are searched 1 ply shallower and re-searched at full depth if they turn out better. **Null move** from depth 3.
- **Iterative deepening** on time; when time runs out mid-iteration, the previous iteration's result is still usable.

| Bot | Style |
|---|---|
| `search` | Search bot – ~4 s/move in the opening, ~3 s in the middlegame/endgame (`maxTimeMs=4000`, `phaseTime.middlegame/endgame=0.75`) |
| `search-fast` | At most 0.3 seconds/move |
| `search-midgame` | Plays fast in the opening, spends 2.5× as much time in the middlegame |
| `search-endgame` | Values Horse/Rook/crossed Pawns higher in the endgame, thinks longer once in the endgame |
| `level-1` … `level-4` | Difficulty levels (see "Game modes") |
| `search-v3` … `search-v6` | Step-3 / step-4 (before reveal priorities) / step-5 (before `hiddenTrapped`) / step-6 (before the opening fixes) versions, hidden from the UI – reference points only |

Params: `depth` (fixed depth – reproducible), `maxTimeMs`, `phaseTime.middlegame`, `qDepth`, `probe`, `tt`, `lmr`, `nullMove`, `pvs`, `randomness`… plus every evaluation weight. Examples: `--a search:depth=3`, `--a search:lmr=false --b search`.

### Reveal priorities (`bots/lib/opening.js`)

The order in which hidden pieces should be revealed, from player experience, applied as long as hidden pieces remain:

1. hidden Pawn on an edge file (a, i) → 2. hidden Pawn on file 3, 7 → 3. hidden centre Pawn → 4. hidden Advisor to the palace centre, hidden Elephant to the centre → 5. hidden Horse → 6. hidden Elephant to the edge → 7. hidden Cannon straight forward → 8. hidden Cannon sideways/backwards → 9. hidden Rook.

The bot uses this table in 2 ways (both on by default):

- **Ordering** (`openingOrder`): reveal moves are tried in the order above.
- **Pruning** (`revealTopKRoot=8`, `revealTopK=4`): at the root only the top 8 reveal moves are considered, 4 at deeper levels. Captures, moves of revealed pieces and positions in check are always fully considered. "Don't reveal into the enemy's mouth" is found by the search itself.

A third option, `development` (e.g. `0.3`): an evaluation bonus for revealing in the right order – off by default because it does not help further.

Results (30 games per option, 0.5 seconds/move, against the previous version – `search-v4`):

| Option | Score | Elo |
|---|---|---|
| Ordering only | 48.3% | ≈ 0 |
| **Ordering + pruning (default)** | **68.3% (+20 =1 −9)** | **+134** |
| + bonus `development=0.3` | 66.7% | +120 |

Starting position: a depth-3 search went from 9 seconds down to 1.5 seconds; at 2 seconds/move the bot reaches depth 3 from the very first move (previously 2).

### Ideas from Jieqi player experience (step 6)

Ideas taken from player guides (mistboard.com, zigavn.com) were implemented as params and each one was played against the current bot (`search`) in the arena at 0.5 s/move. Only the one that clearly helped is on by default; the others stay available as params (off).

| Idea | Param | Games | Score | Kept? |
|---|---|---|---|---|
| **"Khống chế quân úp"**: penalty for each own hidden piece that has moves but every target square is attacked (it cannot be revealed safely); the opponent's trapped pieces count for us | `hiddenTrapped=0.3` | 100 | **61% (+60 =2 −38), ≈ +78 Elo** | **yes (default)** |
| Hidden pieces may not capture in quiescence (much smaller tree in the opening) | `qHiddenPly=0` | 60 | 59% alone, but 45% (40 games) combined with `hiddenTrapped` | no |
| Reveal fewer moves (2 below the root, 5 at the root) | `revealTopK=2,revealTopKRoot=5` | 30 | 43% | no |
| Keep hidden Rook/Cannon squares hidden below the root; fewer reveals once 3 big pieces are out | `revealSkipRoles=RC,revealTopKDeveloped=2` | 30 | 50% | no |
| Bonus for revealed Advisor/Elephant across the river ("Sĩ/Tượng chiến") | `crossedAE=0.5` | 30 | 37% | no |
| Weaker Horse ("Mã trong cờ úp không mạnh") | `H.middlegame=3.5,H.endgame=4` | 30 | 53% | no (inconclusive) |
| Reveal Pawns on files 3/7 before edge Pawns | `pawnOrder=c37` | 60 | 52% | no |

Note: 30 games give an error bar of roughly ±120 Elo, so a single 30-game result can be misleading (two ideas that looked good on the first 30 games lost when combined). Only `hiddenTrapped` stayed positive on three different seed sets.

Final check at 2 s/move ("Rất khó"): new `search` vs the previous version `search-v5`: **50% (+10 =0 −10, 20 games)** – no measurable gain at this time control (the error bar is ±170 Elo; the deeper search may already see most of what the penalty encodes). The gain is clear at 0.5 s/move ("Khó").

### Opening fixes from play (step 7)

| Problem seen in games | Fix | Param |
|---|---|---|
| The bot lets an enemy Horse that came out on the edge jump into its camp instead of pushing the Pawn in front of it to block the Horse's leg ("cản mã") | Bonus for revealing a hidden Pawn so that it blocks a leg of a revealed enemy Horse that can jump into our half (the first try, an evaluation term `horseReach=0.3`, lost in the arena and is now off) | `horseBlockBonus=1.5` (on) |
| A hidden piece in danger is not saved: the move that saves it (often a low-priority reveal, e.g. freeing a square) was dropped by reveal pruning at the root | If a hidden piece of the side to move is attacked and undefended, and at least 3 Rooks/Cannons/Horses are still hidden: no reveal pruning at the root, and below the root its own moves are never pruned | `keepThreatened=true`, `keepThreatenedMinBig=3` (on) |
| The bot raids early with a hidden Cannon onto the enemy's hidden Horse square ("vật pháo giả lên mã giả"); experts do it only after the edge Pawn produced a Rook, to break the enemy's hidden Rook on that side | Penalty on the bot's own move: hidden Cannon capturing a hidden piece, unless it has a revealed Rook AND the opponent's hidden Rooks/Cannons/Horses are worth more than its own (R 9, C 4.5, H 4) | `cannonRaidMalus=1.5` (on) |
| The bot captures with its hidden Rook ("xe giả"), which experts keep hidden because it defends well – unless the target is a Rook / Cannon / Horse | Penalty on the bot's own move at the root: hidden Rook capturing anything but a revealed R/C/H | `hiddenRookCaptureMalus=1.5` (on) |
| The bot captures the opponent's hidden pieces instead of revealing its own, even when the opponent already has a Rook out and it has no fighting piece out | Penalty on the bot's own moves of revealed pieces in that situation (capturing a hidden piece / other moves) | `developFirstMalus=1`, `developFirstQuietMalus=0.3` (on) |
| An enemy Cannon on the edge attacks the bot's hidden Rook, and the bot does not block it with the Elephant/Horse ("gác Tượng/Mã chăn Pháo") – it sees the blocker as walking into the Cannon | Bonus for a quiet reveal that puts a second piece between a revealed enemy Cannon and the bot's hidden Rook | `guardRookBonus=2` (on) |

These penalties/bonuses are in Pawns: such a move is only played if it is that much better than the alternatives. They apply only to the bot's own move (when searching, the opponent may still play these moves), and not when in check or when the moving piece is itself attacked and undefended.

Arena (0.5 s/move, the same 60 games each time, against `search-v6`): first version 43.3% (+25 =2 −33, ≈ −47 Elo); after narrowing rules 1, 2, 3 and 6 as above: **55.8% (+33 =1 −26, ≈ +41 Elo, LOS 82%)** – better, not yet statistically certain.

All six have test positions in `test/search.test.js`. To see why the bot chose a move, use `search:depth=3,debug=true`: `info.root` lists the exact score (and penalty) of every root move. The previous version is kept as the hidden bot `search-v6` for the next arena run.

### King safety and cannon placement (step 8)

Evaluation terms from the user's experience, for both sides (in Pawns). On in `search` (and so in every difficulty level), except "pháo giác", which lost in the arena. The previous version is kept as the hidden bot `search-v7`.

| Idea | Rule | Param in `search` |
|---|---|---|
| Horse check threat | Per square an enemy revealed Horse can jump to next move and check our King from, that we do not guard (at most 2.5 squares per Horse) | `horseCheckThreat=0.4` |
| Enemy central Cannon ("pháo đầu") | Enemy revealed Cannon on our King's file with exactly one piece between, while our King is on its starting square | `cannonFacingKing=0.5` |
| Own Cannon to the centre | Our revealed Cannon on file e, in the opening, while the opponent has ≥ 2 hidden pieces on its Advisor/Elephant squares | `centralCannon=0.3` |
| "Pháo giác" | Our revealed Cannon on the opponent's back rank: per enemy hidden piece on an Advisor/Elephant square that it stops from being revealed (every reveal lands on an attacked square or uncovers a Cannon check) | `bottomCannon` – **off** (0.4 tested) |
| "Pháo trống" | Enemy revealed Cannon on our King's file with nothing between (worse than "pháo đầu"; the defence is to reveal Advisor/Elephant into the centre so two pieces stand between) | `cannonEmptyFile=0.8` |

These terms make the evaluation slower: ~20–25% fewer nodes per second.

Arena, each idea alone vs `search` (40 games, 0.5 s/move, `--seed 601`):

| Idea | Score |
|---|---|
| Horse check threat (`horseCheckThreat=0.4`) | **63.7% (+25 =1 −14)** |
| Pháo đầu + pháo trống (`cannonFacingKing=0.5,cannonEmptyFile=0.8`) | 52.5% (+20 =2 −18) |
| Own Cannon to the centre (`centralCannon=0.3`) | **58.8% (+23 =1 −16)** |
| Pháo giác (`bottomCannon=0.4`) | 45.0% (+17 =2 −21) |
| The two winners together (60 games, `--seed 701`) | **55.8% (+33 =1 −26), ≈ +41 Elo, LOS 82%** |

Decision (user): keep everything except "pháo giác". "Pháo đầu + pháo trống" is on although it was only 52.5% in the arena – the user considers an empty-file Cannon too dangerous to leave unguarded (it decided the game analysed above).

### Edge-Pawn standoff and "phi pháo úp" (step 9)

| Problem seen in games | Fix (root penalty on the bot's own move) | Param |
|---|---|---|
| The bot pushes its revealed edge Pawn further into the mouth of the enemy's hidden edge Pawn, although that hidden Pawn is already held ("the enemy piece is already dead – leave it") – it should reveal a piece instead | Pushing our revealed Pawn on file a / i forward from our river bank while the enemy's hidden Pawn still stands on its start square opposite (any phase; not when our Pawn is attacked and undefended) | `releaseControlMalus=1` |
| "Phi pháo úp": the bot leaps a hidden Cannon into the opponent's half – good if it turns out a strong piece, a stranded weak piece otherwise | Opening only: penalty × probability that it turns out an Advisor/Elephant/Pawn (≈ 0.6 at the start) | `cannonLeapMalus=1` |

Previous version kept as the hidden bot `search-v8`.

Arena vs `search-v8` (0.5 s/move): the first, broad versions together lost (60 games, 38.3%: the Pawn rule penalised every Pawn move onto a square attacked by any hidden piece). After narrowing them as above, each alone (40 games, `--seed 901`): edge-Pawn rule **57.5% (+23 −17, ≈ +53 Elo)**, Cannon rule 50.0% (+19 =2 −19, neutral).

### Revealed-strength balance (step 12)

User's experience (2026-11-13), after a game where the bot's Rook went raiding alone for 6 moves while Red revealed 10 pieces. All rules are root-only adjustments of the bot's own moves (like the step-7 habits), opening + middlegame only.

**Revealed strength** = Rook 9, Cannon 4.5, Horse 4, crossed Pawn 1 (Advisors, Elephants, uncrossed Pawns 0). D = ours − theirs; `strengthGap=3`: D ≤ −3 *behind*, D ≥ 3 *ahead*, otherwise *equal*.

| Rule | When | Param |
|---|---|---|
| 1. Reveal the Pawn row first (when the landing square is safe: unattacked, or defended and not hit by a revealed P/A/E) | behind, equal | `pawnRowRevealBonus=0.4` |
| 2. Reveal more pieces instead of playing the revealed ones: quiet move of a revealed piece / revealed piece taking a Pawn or a hidden piece | behind | `behindQuietMalus=1`, `behindCaptureMalus=0.5` |
| 3. Play the revealed pieces: quiet reveal off the Pawn row | ahead | `aheadRevealMalus=0.3` |
| 3–4. Control: bonus per enemy hidden piece newly unable to reveal safely (`countTrappedHidden` definition, expectation over our reveal outcomes), penalty per one released | ahead (× 1), equal (× 0.5) | `controlBonus=0.4`, `controlEqualFactor=0.5` |
| 6. A revealed enemy Rook hits our hidden piece on a back-rank Advisor square next to the King: reveal it or block the line with a reveal | any phase | `palaceGuardBonus=1` |

Exemptions (rules 2–4): taking a revealed R/C/H, the mover attacked and undefended, the move gives check, in check. `developFirstMalus/QuietMalus` (the narrow case "nothing out vs an enemy Rook") are now 0 in `search` – covered by rule 2. Rule 5 (no third consecutive move with the same piece) was postponed. Previous version kept as the hidden bot `search-v9`.

Arena vs `search-v9` (0.5 s/move): as first specified, rule 2 also lifted root reveal pruning (`behindNoRootPrune=true`) → **1 win in 12 games** (the root then holds ~60 moves: far too shallow) – now off. With pruning kept, 76 games (`--seed 1001` + `--seed 1101`, 38 each): **53.3% (+38 =5 −33, ≈ +23 Elo, LOS ≈ 72%)** – the two seed sets disagree (43.4% / 63.2%), so not significant. Rule 6 alone (`search-v9:palaceGuardBonus=1`, 50 games, `--seed 1201`): 52.0% (+25 =2 −23, neutral).

### Local engine bot (2026-12-02)

If the native engine [engine-coup](../engine-coup) is running on the same computer (`http://127.0.0.1:5000`) when the
page opens, a fourth bot "Bot Engine (máy local)" appears in the bot lists. Its moves come from the engine (up to
10 s per move). If the engine fails (3 retries) or does not answer in time, a popup says so and the game goes on with
the default bot. The page on GitHub Pages works as before when no engine is running.

### Step 20 – reveal first while many pieces are hidden (2026-11-30)

While more than 20 hidden pieces are on the board, moving an already revealed piece (without capturing, checking or
escaping) costs 0.4: the bot reveals new pieces first. Arena: 61% over 80 games against the previous version
(`search-v19`).

### Step 19 – keeping hidden pieces (2026-11-30)

- A hidden piece on a Rook square still moves like a Rook (and on a Cannon square like a Cannon): it is worth more
  while hidden (+1.5 / +0.75, less in the endgame), and the bot reveals them only when it has to (−1 / −0.5).
- Hidden pieces that cannot be revealed safely are worth less: a hidden Pawn held by a revealed enemy Pawn counts 1; a
  hidden Advisor whose palace centre is blocked by its own piece loses 0.5 / 1.5 / 2.5 depending on how many moves it
  takes to clear the way.
- The bot avoids trading its revealed pieces for hidden ones: a revealed Horse/Cannon only trades itself for an enemy
  hidden piece if that piece is likely a Rook (> 1/3) or would win the game as a Rook; a revealed Rook never does.
- Implemented but switched off (the arena showed the bot weaker with them): +0.3 for each hidden piece the bot keeps,
  and "a hidden Cannon only raids the enemy's hidden Horse square with more Rooks out" (hidden bot `search-v19-full`).
- Previous versions: hidden bots `search-v16` and `level-4-v16` (the "Đấu với máy" bot before this step).

### Thinking one ply deeper near the end (2026-11-27)

The battery-saving bot does not start a deeper search it expects not to finish. With 20 pieces or fewer on the board
it now forecasts less cautiously (safety factor 1.2 instead of 1.5): late in the game one more ply often decides, and
the positions are cheaper to search. The maximum work per move is unchanged. Previous version: hidden bot `search-v15`.

### Skipping moves that give material away (2026-11-25)

Inside the search tree the bot no longer looks at quiet moves that simply hand over a piece: landing on a square the
opponent attacks and nobody defends, or putting a hidden piece / Rook / Cannon / Horse into the mouth of a revealed
enemy Pawn (moves that give check are kept). Such reveals also no longer use up one of the few reveal moves the bot
examines, so safer reveals get searched instead. Previous version: hidden bot `search-v14`.

### Root tie bug fix (2026-11-23)

In a reported game the bot let its Rook be taken (Mã e6→g7 while the Rook on g3 was attacked). The cause was a
rounding error at the root: a move with a style penalty/bonus that was only proven "not better" could, by one
floating-point unit, look better than the best move. Root scores are now compared with a small tolerance
(`rootEps`). Previous version: hidden bot `search-v13`.

### Keep the King home (step 13)

User's experience (2026-11-13): experts rarely move the King. In a game the bot recaptured a Cannon on e8 with the King (e9xe8) instead of the hidden Advisor-square piece – a near tie (+2.21 vs +1.98 at depth 4), decided by the 1/3 chance that the hidden piece turns out a Pawn, which then stands on the palace centre (`P.palaceCenter = −1`).

Root penalty on the King's **first** move off its start square (e0 / e9): forward `kingUpMalus=1`, sideways `kingSideMalus=0.3`. Opening + middlegame only, while the opponent still has a Rook or Cannon (revealed or hidden); also when the King captures; not when in check. Previous version kept as the hidden bot `search-v10`. Not arena-tested yet.

### Step 17 – the hidden piece on an Advisor square

Only a real threat counts: two enemy Rooks that can double on that file, or one Rook plus the enemy King on (or one
step from) that file – then our King cannot recapture (flying general). A single Rook is ignored. Defence: reveal the
hidden Horse / Elephant of that wing so the hidden corner Rook guards the square (0.8), bring a revealed defender
(0.4), and do not reveal the Advisor-square piece itself (−0.5: it may not be an Advisor, and a Pawn on the palace
centre boxes the King in). The step-12 "palaceGuardBonus" is off. The battery-saving `level-4` now always finishes
depth 3 (same 1.2M-node cap). Reference `search-v12`.

### Rule option: "đi tiên nước dưới"

`rules.firstMoveBack` (UI: "Nước đầu tiên" → "Đi tiên nước dưới"): the very first move of the game may not open one of
the 5 hidden Pawns; it must be a piece of the back rows. The second player's first move is free.

### Endgame budget

The battery-saving bot's budget is CPU per move, counted in nodes: endgame nodes are cheaper (fewer pieces), so the
endgame budget is 1.4 × the opening's (1.68M instead of 1.2M nodes) – the same thinking time, about half a ply deeper.

### Game review

Once a game is over, step through it with the buttons under the board (⏮ ◀ ▶ ⏭, or the arrow / Home / End keys), or
click a line of the log; ▷ plays the moves by itself (one per second), ❚❚ (or Space) pauses. "📋 Sao chép" (next to the log heading, any time) copies the log with its seed to the clipboard; "Mở biên bản…" opens a pasted log (with its
"Seed: …" line) for review – with the right seed the game is rebuilt exactly, otherwise the identities written in the
log are used.

### Hidden information

Like a real Jieqi game, a side only knows the identity of the hidden pieces IT captured. `Jieqi.viewFor(state, side)`
gives that side's view (own pool without the hidden pieces it lost, those identities removed, no RNG; keys re-computed
so repetitions still match). The bots always get their view (UI and arena); against the computer the UI shows the
human's view: "1 quân úp" for what the bot took, the human's pool with "N quân úp đã bị ăn, chưa rõ là quân gì".
After the game (and with two human players) everything is shown.

### Step 16 – pháo trống, tượng nhòm tâm, giải vây, nước thừa (user's game report 2026-11-18)

- **Pháo trống coming** (enemy revealed Cannon on our King file, ≤ 2 of our pieces between in our half, square in front
  of the King empty): root bonus 2.5 for putting an Advisor / Elephant on that file in front of the King – even onto a
  square an enemy Elephant attacks, so that a later Cannon check can be blocked (pháo đầu instead of pháo trống).
- **Tượng nhòm tâm** (enemy Elephant aiming at our palace centre through an empty eye), once the Pawn row is revealed:
  bonus 0.6 for chasing it (new attack from a safe square; +0.2 for a hidden Horse) or blocking its eye; those moves
  are kept by the root pruning.
- Evaluation: pháo đầu with the King off its start square 0.5, Cannon with 2 pieces between 0.25, palace centre empty
  and attacked while a Cannon is on the file 0.5.
- No releasing of controlled hidden pieces: the Pawn-standoff rule on every file, and 0.6 per released piece when
  behind / in the endgame.
- Wasted moves: same revealed piece again 0.3 (third time 0.6); revealed Advisor / Elephant into the enemy half 0.5.
- Search fix: no LMR for quiet moves attacking the enemy palace (a reduced Rook move to the 8th rank hid a mate).

Reference `search-v11`. Arena vs search-v11, 60 games at 0.5 s/move: 51.7% (≈ +12 Elo, within noise).

### Faster search (step 10)

Exact speed-ups – the bot plays exactly the same moves with the same node counts, only faster (checked against the old code on ~45,000 random positions, perft unchanged):

| Change | Why it helps |
|---|---|
| Legal-move shortcut | When not in check, a non-King move can only expose our King if it leaves/enters the King's file or rank, or leaves a square diagonally next to the King (Horse leg / Elephant eye). Other moves skip the self-check test |
| Attack map | One pass marks every square a side attacks, instead of one `isSquareAttacked` call per square (used by the "trapped hidden piece" term) |
| One-pass evaluation scan | Mobility, check and trapped hidden pieces for both sides from one loop and two attack maps |
| Cheaper king-safety terms | King and Horse squares collected in the evaluation's main loop; Horse check threats tried in place, no board copies |
| `makeMove` | Copies the board array but clones only the moving piece (pieces are never modified once on the board) |

Result: depth 3 on the 6 bench positions 4.0 s → 2.0 s (2×), opening positions 16.3 s → 9.2 s; perft(3) 450 → 240 ms. Arena proxy (the old speed = `timeScale=0.56`): **62.5% (+23 =4 −13, ≈ +89 Elo, LOS 95%)** at 0.5 s/move.

Tried and left off (params kept): `qRevealUnknown=true` (a hidden piece capturing in quiescence stays hidden – 3× fewer nodes but 36.3%), `ttKeep=true` (keep the transposition table between moves – 58.8% then 45.0% on a second seed set, ≈ 52% over 80 games).

### Fast mutable position (step 14)

The engine keeps an immutable state of piece objects (simple and safe for the UI), so the search used to copy the board
and read strings at every node. The tree below the root now runs on one mutable position that is changed in place
(`bots/lib/fastpos.js`): an `Int8Array` board (piece code = kind | hidden 8 | Black 16), `make()`/`unmake()`, the
engine's position key and repetition chain updated incrementally, typed move lists and per-ply buffers (no allocation
per node). `bots/lib/fastsearch.js` is a line-by-line port of `search()` / `qsearch()` / `moveValue()` / the move
ordering; the root (iterative deepening, root pruning, style rules) stays in `search.js` and calls it per root move.

It is **exact**: same legal moves in the same order, same position keys, bit-identical evaluation scores (same terms
summed in the same order), hence the same moves, scores and node counts (`test/fastpos.test.js` cross-checks the
position against the engine and the evaluation on ~200 random positions, and the search against `fast=false`, also
on repetition positions). Extra exact speed-ups: an evaluation cache by position key (the Star2 probe and the child's
stand-pat evaluate the same position – 43% of the evaluations are repeats) and a single pass for material, move counts
and attack maps.

| Same machine | Before | After |
|---|---|---|
| depth 3, 6 bench positions | 2.18 s | 0.42 s (5.2×) |
| opening, depth 4 | 22.8 s | 5.2 s (4.4×) |
| middlegame (ply 30) depth 5 / late (ply 60) depth 6 | 2.8 s / 1.7 s | 0.7 s / 0.37 s |
| 4 s budget: depth reached (opening / ply 30 / ply 60) | 3 / 5 / 6 | 3 + partial 4 / 6 / 7 |

`fast=false` keeps the old engine-state search (the reference). Evaluation terms or search params the fast path does
not implement (`horseReach`, `bottomCannon`, `development`, `qRevealUnknown`, `ttKeep`, `revealSkipRoles`) fall back
to it automatically. **A change to the evaluation (`eval.js`) or to the tree search in `search.js` must be mirrored in
`fastpos.js` / `fastsearch.js`** – `test/fastpos.test.js` fails otherwise.

### CPU budget per move (step 15) – "Đấu với máy" (`level-4`)

After ~10 minutes on an iPhone (Safari) the phone got hot: the bot used its whole budget (3–4 s of one full core) on
every move. `level-4` (the bot of "Đấu với máy") is now `search` + three root rules that cut the work per move
(`ECO_PARAMS` in `search.js`; all off in `search` itself, so arena references are unchanged):

| Param | Effect |
|---|---|
| `predictStop` | Do not start an iteration predicted not to finish (cost of the last one × growth of the last two, clamped [3, 20], × `predictSafety` 1.5) – instead of starting one that the deadline cuts |
| `maxNodes` 1 200 000 | Node budget per move (also a hard cap) – the same work on every device |
| `easyMargin` 3 | From depth 3, stop when the best move is ≥ 3 Pawns better than every other root move |

On 30 fixed positions from two games (cloud box, time × 1.8 to mimic a Mac's 4 s): **−77% nodes per move** (1.70M →
0.40M), average depth 6.8 → 5.9, same move as the full bot in 26/30 positions. Not arena-tested yet (`level-4` vs
`search`).

### Progress (measured in the arena, 0.3 seconds/move)

| Milestone | Result |
|---|---|
| Step 3: `search-v3` vs `greedy` | 92.5% (0.5 seconds/move) |
| Step 4: `search` vs `search-v3` | **85% (+31 =6 −3), +301 Elo**; average depth 4.3 vs 2.5 |
| Step 4: `search` vs `greedy` | **100% (30/30 games)** |

### Optimisations in step 4

| | Before | After |
|---|---|---|
| Legal move generation | 110 µs | 11 µs (check detection scans outward from the King, make/unmake in place on the board, no allocation) |
| Check detection | 2.9 µs | 0.6 µs |
| Depth-2 search (6 positions) | 26 seconds, 1 million nodes | 0.9 seconds, 71 thousand nodes |
| Depth reached in 0.5 seconds | 1–4 | 2–6 |

Re-measure with `npm run bench` (or `node arena/bench.js search:lmr=false 1,2,3`). `perft(3)` in the bench must stay unchanged after every engine optimisation – a change means the rules were altered by accident.

**Known limitations**: the starting position (perfectly balanced, every move is a reveal) still only reaches depth 2 in ~1 second.

### Rules from a Jieqi book (step 21)

From "Bí quyết trở thành cao thủ cờ úp": own revealed Pawns stuck in the palace (−1), trapped hidden pieces weighted by
role / pool value / phase, Elephant value by its lattice ("tượng chiếu tướng" / "soi tâm" +0.5, odd-file −0.3),
"pháo đáy" (own Cannon on the back rank), the "chiết quân" penalty by outcome, the hole left by a hidden-Cannon raid,
and hidden-for-hidden Cannon swaps once we are developed. These rules are only in their own bot, **Bot tính sâu**
(`level-4-book`, named "Bot đọc từ sách" at first = Bot cải tiến + the book rules, the default bot; `search-book` for the arena) – the other bots are
unchanged. Arena `search-book` vs `search`: 48.6%
over 140 games (neutral).

## Arena (bot vs bot)

```bash
npm run bots                                          # list bots
npm run bench                                         # engine + bot benchmarks
npm run arena -- --a greedy --b random --games 200
npm run arena -- --a greedy:revealBonus=0 --b greedy -n 400 -j 8 --out results/test.json
npm run arena -- --a my-bot --b greedy --tc 60+1      # real clock 60s + 1s/move, running out of time loses
```

- Each seed is played twice with colours swapped, for fairness. Same seed + same bots ⇒ identical result (reproducible for debugging).
- Output: wins/draws/losses (split by colour), Elo difference with a 95% confidence interval, LOS (probability that A is stronger than B), time per move, average depth, end reasons.
- A bot that plays an illegal move or throws ⇒ loses (`illegal-move`, `bot-error`), with details recorded.
- Beyond `--max-plies` (default 300) ⇒ adjudicated as a draw.
- `--out` saves every game (seed + moves); rebuild one with `replay(J, record)` from `arena/match.js`.

Reference points: `greedy` vs `random` ≈ 95%; `search-v3` vs `greedy` ≈ 92.5%; `search` vs `search-v3` ≈ 85%.

## Open-source references

- [wenpinglaoyao/jieqiGame](https://github.com/wenpinglaoyao/jieqiGame)
- [Warm-rain/Pikafish](https://github.com/Warm-rain/Pikafish) (Pikafish fork for Jieqi)
- [arthuryangcs/JieqiAI](https://github.com/arthuryangcs/JieqiAI)
