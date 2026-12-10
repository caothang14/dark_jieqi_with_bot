/*
 * Search bot: alpha-beta (negamax) + chance nodes for reveals (expectimax, Star1-style pruning)
 * + quiescence (keeps searching captures) + time-based iterative deepening.
 *
 * Params (overridable via the spec, e.g. 'search:depth=3' or 'search:maxTimeMs=500,R.endgame=11'):
 *   depth        >0: search exactly this depth (reproducible, machine-independent); 0: time-based
 *   maxDepth     maximum depth for time-based search
 *   maxTimeMs    time cap per move (ms)
 *   timeScale    multiplier on the suggested time
 *   phaseTime    time multiplier per game phase { opening, middlegame, endgame }
 *   qDepth       maximum quiescence depth in plies
 *   qHiddenPly   hidden pieces may capture in quiescence only at plies < this value
 *   qCheckPly    consider all check evasions in quiescence at plies < this value
 *   deltaMargin  delta-pruning margin in quiescence
 *   chanceBound  score bound at chance nodes (child scores are clamped to [-b, b])
 *   probe        probe first at chance nodes (Star2) – turn off to compare
 *   tt, ttSize   transposition table (on/off, max entries)
 *   qRevealUnknown in quiescence a hidden piece that captures stays hidden (expected value) instead of branching
 *                into every identity – approximation, much smaller trees in the opening
 *   ttKeep       keep the transposition table from one move to the next (same params) instead of starting empty
 *   nullMove, nullR, nullMinDepth   null-move pruning (let the opponent move twice)
 *   lmr, lmrMinDepth, lmrAfter      late move reduction: search later quiet moves 1 ply shallower
 *   pvs          search moves after the first with a null window (Principal Variation Search)
 *   repetition   understand the Chinese repetition rules (avoid perpetual check/chase when we are the violator)
 *   openingOrder order reveal moves by the priority table (lib/opening.js)
 *   revealTopK   >0: below the root only consider the top K reveal moves by priority (captures are always all considered)
 *   revealTopKRoot >0: at the root only consider the top K reveal moves by priority
 *   revealSkipRoles  e.g. 'RC': below the root never reveal (without capturing) a hidden piece standing on a Rook/Cannon
 *                square, unless it is attacked or we are in check – those stay hidden for defence ('' = off)
 *   revealTopKDeveloped >0: below the root, once the side to move has >= developedCount revealed Rooks/Cannons/
 *                Horses, consider at most this many reveal moves (instead of revealTopK)
 *   keepThreatened  a hidden piece attacked and not defended is "in danger": at the root no reveal move is pruned
 *                (the way out may be a low-priority reveal: moving it, blocking, freeing a square for it), below the
 *                root the piece's own moves are never pruned – only while the side still has at least
 *                keepThreatenedMinBig (3) Rooks/Cannons/Horses hidden in its pool (default on, step 7)
 *   cannonRaidMalus, hiddenRookCaptureMalus   root-only penalties (in Pawns) for moves experts avoid: a hidden
 *                Cannon capturing a hidden piece before we have a revealed Rook; a hidden Rook capturing anything but
 *                a revealed Rook/Cannon/Horse. See styleMalus(). 0 = off
 *   developFirstMalus, developFirstQuietMalus   root-only: when the opponent has a revealed Rook and we have no
 *                revealed Rook/Cannon/Horse, penalise moves of revealed pieces (capturing a hidden piece / other
 *                moves) so the bot reveals pieces first. 0 = off
 *   guardRookBonus root-only bonus for a quiet reveal that blocks a revealed enemy Cannon attacking our hidden Rook
 *   horseBlockBonus root-only bonus for revealing a hidden Pawn so that it blocks a leg of a revealed enemy Horse
 *                that could jump into our half ("cản mã")
 *   cannonRaidMalus applies unless we have a revealed Rook AND the opponent's hidden R/C/H are worth more than ours;
 *                when the Cannon is attacked and undefended it is multiplied by cannonRaidChasedFactor (0.5) if the
 *                Cannon also has a safe quiet move, else 0
 *   releaseControlMalus root-only penalty for pushing our revealed edge Pawn (a / i) from our river bank into the
 *                mouth of the enemy's hidden edge Pawn opposite – that Pawn is already held, reveal a piece instead
 *   cannonLeapMalus root-only, opening only: penalty × P(weak piece: A/E/P) for a hidden Cannon leaping into the
 *                opponent's half
 *   strengthGap  step 12 (user's experience): compare the revealed strength of both sides (Rook 9, Cannon 4.5,
 *                Horse 4, crossed Pawn 1) at the root, opening + middlegame only. D <= -gap: "behind", D >= gap:
 *                "ahead", otherwise "equal". 0 = rules 1–4 off. See balanceAdj().
 *   pawnRowRevealBonus  (behind / equal) root bonus for safely revealing a hidden piece on our Pawn row
 *   behindQuietMalus, behindCaptureMalus  (behind) root penalty for quiet moves of revealed pieces / revealed
 *                pieces capturing a Pawn or a hidden piece – reveal more pieces instead
 *   behindNoRootPrune  (behind) no root reveal pruning: back-rank reveals are considered too
 *   aheadRevealMalus  (ahead) root penalty for a quiet reveal of a piece off the Pawn row – play the revealed pieces
 *   controlBonus, controlEqualFactor  (ahead; equal × factor) root bonus per enemy hidden piece newly kept from
 *                revealing safely (J.countTrappedHidden definition), penalty per one released
 *   palaceGuardBonus  root bonus for a quiet reveal that removes a revealed enemy Rook's direct attack on our hidden
 *                piece on a back-rank Advisor square next to our King ("lên Sĩ khi Xe địch nhắm vào Cung")
 *   kingUpMalus, kingSideMalus  step 13 (user): root penalty for the King's first move off its start square –
 *                forward (e9→e8 / e0→e1) costs more than sideways – opening + middlegame, while the opponent still
 *                has a Rook or Cannon (revealed or hidden). Also when the King captures; not when in check
 *   pawnOrder    reveal order of hidden Pawns: 'edge' (edge files first) or 'c37' (files 3/7 first)
 *   fast         true (default): search the tree on the fast mutable position (lib/fastpos.js, lib/fastsearch.js);
 *                false: on engine states (the reference implementation – same results, slower)
 *   maxNodes, predictStop, easyMargin, easyMinDepth   eco (step 15) – spend less CPU per move: node budget, do not start
 *                an iteration predicted not to finish, stop early on an obvious move. See stopAfterIteration()
 *   debug        true: no alpha narrowing at the root and info.root = [{ from, to, score, pen }] for every root move
 *   randomness   >0: weaker, more human play for the difficulty levels: every root move gets an exact score
 *                (no alpha narrowing at the root) and the move is picked at random among those at most
 *                `randomness` worse than the best (closer to the best = more likely). 0 = always the best move
 *   development  (evaluation weight) reward revealing in priority order
 *   + every evaluation weight (bots/lib/eval.js): 'R.endgame', 'mobility', ...
 */
JieqiBots.module(function (root) {
  'use strict';
  const Bots = root.JieqiBots;
  const E = Bots.lib.eval;

  const INF = 1e9;
  const TIMEOUT = { timeout: true };
  const ORDER_VALUE = { K: 0, R: 9, C: 4.5, H: 4, A: 2, E: 1, P: 1 };
  const HIDDEN_ORDER_VALUE = 3;

  /**
   * Outcomes of a move, by decreasing probability. Only split on what OUR piece is revealed as (since that decides
   * how it moves afterwards). Capturing a hidden piece does not split: the board after the capture is the same for
   * every identity, and leaving the pool unchanged gives exactly the expected probabilities (captureUnknown).
   */
  function outcomes(state, J, m, unknownReveal = false) {
    const mover = state.board[m.from];
    const target = state.board[m.to];
    const cap = target && target.hidden ? { captureUnknown: true } : null;
    if (!mover.hidden) return [{ prob: 1, opts: cap }];
    // approximation (quiescence): the capturing hidden piece stays hidden – one branch instead of up to 6
    if (unknownReveal) return [{ prob: 1, opts: { ...cap, revealUnknown: true } }];
    const list = Object.entries(J.revealProbabilities(state, mover.side))
      .map(([t, p]) => ({ prob: p, opts: { ...cap, revealAs: t } }));
    return list.sort((a, b) => b.prob - a.prob);
  }

  // ── Zobrist hashing: one random number per (square, piece), XORed; two 32-bit halves form a 53-bit key ──
  const PIECE_CODE = { K: 0, A: 1, E: 2, H: 3, R: 4, C: 5, P: 6 };
  const POOL_TYPES = ['A', 'E', 'H', 'R', 'C', 'P'];
  const Z = (() => {
    const rnd = Bots.seededRandom(0x5eed);
    const r32 = () => (rnd() * 4294967296) >>> 0;
    const mk = (n) => { const a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = r32(); return a; };
    // piece key: side(2) × [7 revealed types + 7 hidden roles] = 28
    return { a: mk(90 * 28), b: mk(90 * 28), turnA: r32(), turnB: r32(), poolA: mk(2 * 6 * 16), poolB: mk(2 * 6 * 16) };
  })();
  function hashState(state) {
    let h1 = 0, h2 = 0;
    const board = state.board;
    for (let i = 0; i < 90; i++) {
      const pc = board[i];
      if (!pc) continue;
      const k = i * 28 + (pc.side === 'r' ? 0 : 14) + (pc.hidden ? 7 + PIECE_CODE[pc.role] : PIECE_CODE[pc.type]);
      h1 ^= Z.a[k]; h2 ^= Z.b[k];
    }
    if (state.turn === 'b') { h1 ^= Z.turnA; h2 ^= Z.turnB; }
    for (let s2 = 0; s2 < 2; s2++) {
      const pool = state.pools[s2 === 0 ? 'r' : 'b'];
      for (let t = 0; t < 6; t++) {
        const c = Math.min(15, pool[POOL_TYPES[t]] || 0);
        if (c) { const k = (s2 * 6 + t) * 16 + c; h1 ^= Z.poolA[k]; h2 ^= Z.poolB[k]; }
      }
    }
    return (h1 >>> 0) * 2097152 + (h2 & 0x1fffff);
  }

  const NULL_WINDOW = 0.01;
  /**
   * Does `side` have a hidden piece "in danger": attacked by the opponent and not defended?
   * Then reveal moves are not pruned at that node – the way out may be a low-priority reveal (moving the piece,
   * blocking, or freeing a square for it), which the priority table would otherwise drop.
   */
  function hasThreatenedHidden(J, state, side) {
    const board = state.board, enemy = J.opp(side);
    for (let i = 0; i < board.length; i++) {
      const pc = board[i];
      if (pc && pc.hidden && pc.side === side && J.isSquareAttacked(board, i, enemy) && !J.isSquareAttacked(board, i, side)) return true;
    }
    return false;
  }

  /** Rooks + Cannons + Horses of `side` still hidden (in its pool). */
  const poolBig = (state, side) => { const pl = state.pools[side]; return (pl.R || 0) + (pl.C || 0) + (pl.H || 0); };
  /** Value of the strong pieces still hidden for `side`: Rook 9, Cannon 4.5, Horse 4 per piece in the pool. */
  const poolStrength = (state, side) => { const pl = state.pools[side]; return 9 * (pl.R || 0) + 4.5 * (pl.C || 0) + 4 * (pl.H || 0); };

  const CANNON_LEAP_W = { R: 0, C: 0, A: 0, P: 0.5, H: 1, E: 1 };   // step 21: cannonLeapByOutcome
  function hasRevealedRook(state, side) {
    for (const pc of state.board) if (pc && pc.side === side && !pc.hidden && pc.type === 'R') return true;
    return false;
  }

  /** Step 12: strength of `side`'s revealed fighting pieces – Rook 9, Cannon 4.5, Horse 4, crossed Pawn 1. */
  function revealedStrength(J, state, side) {
    let s = 0;
    for (let i = 0; i < 90; i++) {
      const pc = state.board[i];
      if (!pc || pc.hidden || pc.side !== side) continue;
      if (pc.type === 'R') s += 9;
      else if (pc.type === 'C') s += 4.5;
      else if (pc.type === 'H') s += 4;
      else if (pc.type === 'P' && (side === 'r' ? J.Y(i) <= 4 : J.Y(i) >= 5)) s += 1;
    }
    return s;
  }
  function hasHidden(state, side) {
    for (const pc of state.board) if (pc && pc.hidden && pc.side === side) return true;
    return false;
  }
  /** Board after moving the piece on m.from to m.to, the piece unchanged (a hidden piece keeps acting by its role). */
  function boardAfter(state, m) {
    const b2 = state.board.slice();
    b2[m.to] = b2[m.from]; b2[m.from] = null;
    return b2;
  }

  /** A revealed Pawn of `by` attacks square sq on board b (forward; sideways once across the river). */
  function pawnHits(J, b, sq, by) {
    const x = J.X(sq), y = J.Y(sq), fwd = by === 'r' ? -1 : 1;
    const isPawn = (q) => q && q.side === by && !q.hidden && q.type === 'P';
    if (y - fwd >= 0 && y - fwd <= 9 && isPawn(b[J.idx(x, y - fwd)])) return true;
    const crossedHere = by === 'r' ? y <= 4 : y >= 5;
    return crossedHere && ((x > 0 && isPawn(b[J.idx(x - 1, y)])) || (x < 8 && isPawn(b[J.idx(x + 1, y)])));
  }

  /**
   * hangPrune (2026-11-25, user): a quiet move that just gives material away – the mover lands on a square the enemy
   * attacks and nobody defends, or a hidden piece / Rook / Cannon / Horse steps into the mouth of a revealed enemy Pawn.
   * Not when the move gives check (King moves are never "hanging": they are illegal into an attack anyway).
   */
  function hangingMove(J, state, m) {
    const pc = state.board[m.from];
    if (state.board[m.to] || (!pc.hidden && pc.type === 'K')) return false;
    const side = state.turn, enemy = J.opp(side), b2 = boardAfter(state, m);
    if (!J.isSquareAttacked(b2, m.to, enemy)) return false;
    const k = J.kingSquare(b2, enemy);
    if (k >= 0 && J.isSquareAttacked(b2, k, side)) return false;
    if (!J.isSquareAttacked(b2, m.to, side)) return true;
    return (pc.hidden || pc.type === 'R' || pc.type === 'C' || pc.type === 'H') && pawnHits(J, b2, m.to, enemy);
  }

  /** Number of revealed Rooks, Cannons and Horses of `side`. */
  function bigPiecesOut(state, side) {
    let n = 0;
    for (const pc of state.board) if (pc && pc.side === side && !pc.hidden && (pc.type === 'R' || pc.type === 'C' || pc.type === 'H')) n++;
    return n;
  }
  const naturalLimit = (state) => (state.rules && state.rules.naturalLimit) || 120;
  /** Has pieces other than King and Pawns (avoid null move in Pawn-only endgames – zugzwang-prone). */
  function hasPieces(state, side) {
    for (const pc of state.board) if (pc && pc.side === side && (pc.hidden || (pc.type !== 'K' && pc.type !== 'P'))) return true;
    return false;
  }

  /** Transposition tables kept between moves, one per set of bot params (both arena bots share one process). */
  const KEPT_TT = new Map();
  function keptTable(p) {
    const key = JSON.stringify(p);
    let t = KEPT_TT.get(key);
    if (!t) {
      if (KEPT_TT.size >= 4) KEPT_TT.clear();
      t = new Map();
      KEPT_TT.set(key, t);
    }
    return t;
  }

  function createSearcher(J, ctx, w) {
    /** The piece on `sq` is attacked by the opponent and not defended. */
    const isThreatened = (state, sq) => {
      const side = state.board[sq].side;
      return J.isSquareAttacked(state.board, sq, J.opp(side)) && !J.isSquareAttacked(state.board, sq, side);
    };
    const p = ctx.params;
    const WIN = w.win;
    const MATE_ZONE = WIN - 500;
    const BOUND = p.chanceBound;
    const history = new Int32Array(90 * 90);
    const killers = [];                                   // killers[ply] = [m1, m2] (from*90+to)
    let nodes = 0;
    let deadline = Infinity;

    const pieceOrderValue = (pc) => (pc.hidden ? HIDDEN_ORDER_VALUE : ORDER_VALUE[pc.type]);

    const OP = Bots.lib.opening;
    function orderScore(state, m, ply) {
      const mover = state.board[m.from];
      const target = state.board[m.to];
      if (target) return 100000 + pieceOrderValue(target) * 100 - pieceOrderValue(mover); // MVV-LVA
      const k = killers[ply], code = m.from * 90 + m.to;
      if (k && (k[0] === code || k[1] === code)) return 90000 - (k[0] === code ? 0 : 1);
      if (mover.hidden && p.openingOrder && OP) {
        // reveal move: order by the priority table (rank 1 first), then by history
        return 60000 - OP.revealRank(state, J, m, p.pawnOrder) * 5000 + Math.min(4000, history[code]);
      }
      return Math.min(80000, history[code]) + (mover.hidden ? 50 : 0);
    }

    function orderMoves(state, moves, ttMove, ply = 0) {
      for (const m of moves) m._o = ttMove && m.from * 90 + m.to === ttMove ? 1e9 : orderScore(state, m, ply);
      return moves.sort((a, b) => b._o - a._o);
    }

    let nodeLimit = Infinity;
    function checkTime() {
      if ((++nodes & 127) === 0 && (ctx.now() > deadline || nodes > nodeLimit)) throw TIMEOUT;
    }

    // ── Transposition table ────────────────────────────────────────────
    // Stores results of positions already searched: reused when reached again (via another move order) and
    // used to try the previous best move first in the next deepening iteration.
    // ttKeep: reuse the table of the previous move (same bot settings) – the next search starts "warm"
    const TT = p.ttKeep ? keptTable(p) : new Map();
    const EXACT = 0, LOWER = 1, UPPER = 2;
    const ttStore = (key, depth, value, flag, move, ply) => {
      if (TT.size > p.ttSize) TT.clear();
      // mate scores are stored relative to the current node
      if (value > MATE_ZONE) value += ply; else if (value < -MATE_ZONE) value -= ply;
      const old = TT.get(key);
      if (!old || old.depth <= depth) TT.set(key, { depth, value, flag, move });
    };
    const ttValue = (e, ply) => (e.value > MATE_ZONE ? e.value - ply : e.value < -MATE_ZONE ? e.value + ply : e.value);

    /**
     * Value of move m from the mover's point of view.
     *   child(next, alpha, beta) – value from the other side's point of view (full search)
     *   probe(next)              – cheap LOWER bound for the other side (e.g. the quiescence stand-pat score)
     * A reveal move is a chance node: take the probability-weighted expectation, with Star2-style pruning:
     * probe first to get an upper bound U_i for each outcome, then search properly with a narrowed window.
     */
    function moveValue(state, m, alpha, beta, child, probe, inQ = false) {
      const outs = outcomes(state, J, m, inQ && p.qRevealUnknown);
      if (outs.length === 1) {
        const next = J.makeMove(state, m, outs[0].opts ? { ...outs[0].opts, fast: true } : { fast: true });
        return -child(next, -beta, -alpha);
      }
      const L = -BOUND;
      const n = outs.length;
      const nexts = new Array(n), U = new Array(n);
      let remU = 0;
      for (let i = 0; i < n; i++) {
        nexts[i] = J.makeMove(state, m, { ...outs[i].opts, fast: true });
        const lb = p.probe ? probe(nexts[i]) : -INF;     // lower bound for the opponent → upper bound for us
        U[i] = lb > -INF ? Math.min(BOUND, Math.max(L, -lb)) : BOUND;
        remU += outs[i].prob * U[i];
      }
      if (remU <= alpha) return remU;                    // probing alone proves this move is bad
      let sum = 0, remP = 1;
      for (let i = 0; i < n; i++) {
        const pr = outs[i].prob;
        remU -= pr * U[i]; remP -= pr;
        // threshold this outcome must beat for the total to be > alpha / >= beta
        const aRaw = (alpha - sum - remU) / pr;
        const bRaw = (beta - sum - remP * L) / pr;
        if (aRaw >= U[i]) return sum + pr * U[i] + remU;  // even its best case cannot save it
        if (bRaw <= L) return sum + pr * L + remP * L;
        // child window clamped to [L, U_i]; hitting the clamp does NOT mean a cutoff
        const a = Math.max(L, aRaw), b = Math.min(U[i], bRaw);
        let v = -child(nexts[i], -b, -a);
        v = v > U[i] ? U[i] : v < L ? L : v;
        sum += pr * v;
        if (v <= aRaw) return sum + remU;                // fail-low: total is certainly <= alpha
        if (v >= bRaw) return sum + remP * L;            // fail-high: total is certainly >= beta
      }
      return sum;
    }

    /** Cheap lower bound for the side to move at a quiescence node: stand-pat score (unless in check). */
    function qProbe(state, qply) {
      if (state.quietPlies >= naturalLimit(state)) return -INF;
      // repeated position: the true score is the ruling, not stand-pat → cannot be used as a bound
      if (p.repetition && qply === 0 && repetitionScore(state, 0) !== null) return -INF;
      if (qply < p.qCheckPly && J.isInCheck(state)) return -INF;
      return E.evaluate(state, J, state.turn, w) + keepTerm(state);
    }

    /**
     * Step 19 (hiddenKeepBonus): + per hidden piece of the bot's own side (root side only), not in the endgame.
     * Step 22 (hiddenKeepMode 'lost', user 2026-12-07): count only hidden pieces the opponent CAPTURED – a capture of a
     * hidden piece leaves the pool unchanged in the search (captureUnknown), a reveal takes one from the pool, so
     * hidden on board − pool total drops only by captures; revealing costs nothing. 'board' = the step-19 count.
     */
    function keepCount(state) {
      let n = 0;
      for (const pc of state.board) if (pc && pc.hidden && pc.side === botSide) n++;
      if (p.hiddenKeepMode === 'lost') { const pl = state.pools[botSide]; for (const t in pl) n -= pl[t]; }
      return n;
    }
    function keepTerm(state) {
      if (!(p.hiddenKeepBonus > 0) || E.gamePhase(state, w) === 'endgame') return 0;
      return (state.turn === botSide ? 1 : -1) * p.hiddenKeepBonus * (keepCount(state) - keepBase);   // vs the root
    }

    function qsearch(state, alpha, beta, ply, qply) {
      checkTime();
      if (state.quietPlies >= naturalLimit(state)) return 0;
      if (p.repetition && qply === 0) { const rv = repetitionScore(state, ply); if (rv !== null) return rv; }
      const inCheck = J.isInCheck(state);
      let best, moves;
      // only consider all check evasions in the first few plies (long chains of checks would blow up the tree)
      const evasion = inCheck && qply < p.qCheckPly;
      if (evasion) {
        moves = J.getLegalMoves(state);
        if (!moves.length) return -(WIN - ply);
        best = -INF;
      } else {
        const stand = E.evaluate(state, J, state.turn, w) + keepTerm(state);
        if (stand >= beta || qply >= p.qDepth) return stand;
        if (stand > alpha) alpha = stand;
        best = stand;
        moves = J.getLegalMoves(state, { capturesOnly: true });
      }
      orderMoves(state, moves);
      const child = (next, a, b) => qsearch(next, a, b, ply + 1, qply + 1);
      const probe = (next) => qProbe(next, qply + 1);
      for (const m of moves) {
        if (!evasion) {
          // hidden pieces may only capture at the first qply (each reveal splits into 6 branches – avoid blow-up)
          if (qply >= p.qHiddenPly && state.board[m.from].hidden) continue;
          // delta pruning: even winning this piece cannot raise the score above alpha
          const victim = state.board[m.to];
          const gain = victim.hidden ? HIDDEN_ORDER_VALUE : ORDER_VALUE[victim.type];
          if (best + gain + p.deltaMargin < alpha) continue;
        }
        const v = moveValue(state, m, alpha, beta, child, probe, true);
        if (v > best) best = v;
        if (v > alpha) alpha = v;
        if (alpha >= beta) break;
      }
      return best;
    }

    /**
     * Repetition (Chinese rules): a position that already occurred (in the game or on the current branch)
     * → ruled right away as if fully repeated: the violator (perpetual check, perpetual chase…) loses, otherwise draw.
     * Returns the score from the mover's point of view, or null if not a repetition.
     */
    const repCache = new Map();
    function repetitionScore(state, ply) {
      const head = state.rep;
      if (!head || head.len < 5 || (state.rules && state.rules.repetition === 'none')) return null;
      let node = head.prev, d = 1, seen = false;
      while (node) { if (d % 2 === 0 && node.key === head.key) { seen = true; break; } node = node.prev; d++; }
      if (!seen) return null;
      let res = repCache.get(head.key);
      if (res === undefined) { const st = J.repetitionStatus(state); res = st ? st.result : null; repCache.set(head.key, res); }
      if (!res) return null;
      if (!res.winner) return 0;
      return res.winner === state.turn ? WIN - ply : -(WIN - ply);
    }

    /**
     * Decision node. probeOnly = only evaluate the first move (in order) → returns a LOWER bound of the node,
     * used as the probe for the chance node above.
     */
    function search(state, depth, alpha, beta, ply, probeOnly) {
      if (depth <= 0) return qsearch(state, alpha, beta, ply, 0);
      checkTime();
      if (state.quietPlies >= naturalLimit(state)) return 0;
      if (p.repetition) { const rv = repetitionScore(state, ply); if (rv !== null) return rv; }
      const key = p.tt ? hashState(state) : 0;
      const e = p.tt ? TT.get(key) : null;
      if (e && e.depth >= depth) {
        const v = ttValue(e, ply);
        if (e.flag === EXACT) return v;
        if (e.flag === LOWER && (v >= beta || probeOnly)) return v;
        if (e.flag === UPPER && v <= alpha && !probeOnly) return v;
      }
      const moves = J.getLegalMoves(state);
      if (!moves.length) return -(WIN - ply);       // checkmated / no moves = loss
      const inCheck = J.isInCheck(state);

      // Null move: if we are still >= beta after letting the opponent move twice in a row → cut.
      if (p.nullMove && !probeOnly && !inCheck && depth >= p.nullMinDepth && beta < MATE_ZONE && beta > -MATE_ZONE
          && hasPieces(state, state.turn)) {
        const ns = { ...state, turn: J.opp(state.turn), quietPlies: state.quietPlies + 1, lastMove: null, rep: null };
        const v = -search(ns, depth - 1 - p.nullR, -beta, -beta + NULL_WINDOW, ply + 1, false);
        if (v >= beta) return v;
      }

      orderMoves(state, moves, e && e.move, ply);
      const child = (next, a, b) => search(next, depth - 1, a, b, ply + 1, false);
      const probe = depth - 1 <= 0
        ? (next) => qProbe(next, 0)
        : (next) => search(next, depth - 1, -INF, INF, ply + 1, true);
      if (probeOnly) return moveValue(state, moves[0], -INF, INF, child, probe);
      const childR = (next, a, b) => search(next, depth - 2, a, b, ply + 1, false);
      const probeR = depth - 2 <= 0
        ? (next) => qProbe(next, 0)
        : (next) => search(next, depth - 2, -INF, INF, ply + 1, true);
      const alpha0 = alpha;
      let best = -INF, bestMove = 0;
      let revealsSeen = 0;
      // Once we have enough big pieces out, revealing more rarely helps ("3 quân lớn đã ra thì tấn công")
      let revealK = p.revealTopK;
      // saving a hidden piece in danger only matters while many strong pieces are still hidden ("còn nhiều quân giá trị")
      const keepThreatenedHere = p.keepThreatened && poolBig(state, state.turn) >= p.keepThreatenedMinBig;
      if (revealK > 0 && p.revealTopKDeveloped > 0 && bigPiecesOut(state, state.turn) >= p.developedCount) {
        revealK = Math.min(revealK, p.revealTopKDeveloped);
      }
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const quiet = !state.board[m.to];
        // hangPrune: skip quiet moves that give material away (after at least one move was searched); they do not
        // take a place among the top revealK reveal moves either
        const hang = p.hangPrune && quiet && !inCheck && best > -INF && hangingMove(J, state, m);
        if (hang && p.hangFreeSlot) continue;
        // Prune reveal moves: below the root only consider the top revealK (non-capturing) reveal moves by
        // priority. Captures, moves of revealed pieces and positions in check: always fully considered.
        if (quiet && !inCheck && state.board[m.from].hidden) {
          // keep hidden Rook / Cannon squares hidden (defence + option value), unless that piece is attacked
          if (p.revealSkipRoles && best > -INF && p.revealSkipRoles.includes(state.board[m.from].role)
              && !J.isSquareAttacked(state.board, m.from, J.opp(state.turn))) continue;
          if (revealK > 0 && ++revealsSeen > revealK && best > -INF
              // below the root, a hidden piece in danger may always try to run away
              && !(keepThreatenedHere && isThreatened(state, m.from))
              // step 26: a reveal that gives check (also as the screen of a Cannon) is never pruned
              && !(p.checkRevealKeep && givesCheck(state, m))) continue;
        }
        if (hang) continue;                        // hangFreeSlot=false: the hanging reveal used up its place
        let v;
        // LMR: late quiet move → search 1 ply shallower with a null window; re-search at full depth if it surprises
        if (p.lmr && depth >= p.lmrMinDepth && i >= p.lmrAfter && quiet && !inCheck && !(p.lmrPalaceExempt && attacksPalace(state, m))) {
          v = moveValue(state, m, alpha, alpha + NULL_WINDOW, childR, probeR);
          if (v > alpha) v = moveValue(state, m, alpha, beta, child, probe);
        } else if (p.pvs && i > 0 && beta - alpha > NULL_WINDOW) {
          // PVS: only prove "not better than alpha" with a null window; re-search fully if it exceeds
          v = moveValue(state, m, alpha, alpha + NULL_WINDOW, child, probe);
          if (v > alpha && v < beta) v = moveValue(state, m, alpha, beta, child, probe);
        } else {
          v = moveValue(state, m, alpha, beta, child, probe);
        }
        if (v > best) { best = v; bestMove = m.from * 90 + m.to; }
        if (v > alpha) alpha = v;
        if (alpha >= beta) {
          if (quiet) {
            history[bestMove] += depth * depth;
            const k = killers[ply] || (killers[ply] = [0, 0]);
            if (k[0] !== bestMove) { k[1] = k[0]; k[0] = bestMove; }
          }
          break;
        }
      }
      if (p.tt) ttStore(key, depth, best, best >= beta ? LOWER : best <= alpha0 ? UPPER : EXACT, bestMove, ply);
      return best;
    }

    /**
     * Step 16: does the moving piece (a hidden one by its role) attack a square of the opponent's palace from m.to?
     * Such quiet moves (Rook to the 8th rank, Cannon / Horse aiming at the palace…) are not reduced by LMR – game report
     * 2026-11-18: Xe f2→f8 (mate threat) was reduced and missed.
     */
    function attacksPalace(state, m) {
      const enemy = J.opp(state.turn), b2 = boardAfter(state, m);
      for (const t of J.pseudoTargets(b2, m.to)) {
        const x = t % 9, y = (t / 9) | 0;
        if (x >= 3 && x <= 5 && (enemy === 'r' ? y >= 7 : y <= 2)) return true;
      }
      return false;
    }

    /**
     * Difficulty levels: pick among the moves scoring at most `randomness` below the best one,
     * weight = 1 - (best - score) / randomness (the best move has weight 1).
     */
    function pickRandomized(best, scores) {
      const cands = scores.filter(([, s]) => s >= best.score - p.randomness)
        .map(([m, s]) => [m, s, 1 - (best.score - s) / p.randomness + 1e-6]);
      let r = ctx.random() * cands.reduce((a, c) => a + c[2], 0);
      for (const [m, s, wt] of cands) {
        if ((r -= wt) <= 0) return { ...best, move: m, score: s, picked: cands.length };
      }
      return best;
    }

    /**
     * Expert habits for our own move at the root (not applied inside the tree, so the opponent's options are
     * still searched in full). The move is only played if it scores this much better than the alternatives:
     *  - cannonRaidMalus: a hidden Cannon capturing a hidden piece ("vật pháo giả lên mã giả") before we have a
     *    revealed Rook – experts do it after the edge Pawn produced a Rook, to break the enemy's hidden Rook there
     *  - hiddenRookCaptureMalus: a hidden Rook ("xe giả", a strong defender) capturing anything but a revealed
     *    Rook / Cannon / Horse
     * No penalty when the moving piece is itself attacked and undefended (capturing is then its way out).
     */
    function styleMalus(state, m) {
      const mover = state.board[m.from], target = state.board[m.to];
      if (!mover.hidden && mover.type === 'K') return kingLeaveMalus(state, m);
      if (!mover.hidden) {
        const tr = tradeHiddenAdj(state, m);
        if (tr) return tr;
        const eq = earlyQuietAdj(state, m);
        if (eq) return eq;
        // "the enemy piece is already dead – leave it": our revealed edge Pawn on its river bank already holds the
        // enemy's hidden edge Pawn opposite (the square between them is ours). Pushing it on walks into that hidden
        // Pawn's mouth for nothing – reveal a piece instead (any phase; not when our Pawn is itself attacked)
        if (!target && p.releaseControlMalus > 0 && edgePawnStandoff(state, m) && !isThreatened(state, m.from)) {
          return p.releaseControlMalus;
        }
        // behind in development (the opponent has a Rook out, we have no Rook/Cannon/Horse out): reveal first
        if (p.developFirstMalus > 0 && bigPiecesOut(state, mover.side) === 0 && hasRevealedRook(state, J.opp(mover.side))
            && !isThreatened(state, m.from) && !(target && !target.hidden && (target.type === 'R' || target.type === 'C' || target.type === 'H'))) {
          return target && target.hidden ? p.developFirstMalus : p.developFirstQuietMalus;
        }
        return 0;
      }
      if (!target) return guardBonus(state, m) + horseBlockBonus(state, m) + cannonLeapMalus(state, m) + revealRoleMalus(state, m);
      if (!target.hidden && (target.type === 'R' || target.type === 'C' || target.type === 'H')) return 0;
      const threatened = isThreatened(state, m.from);
      // raid only once we have a Rook out AND the opponent's hidden pieces are worth more than ours (the swap of
      // two unknown pieces then favours us)
      // step 19 (cannonRaidRookRule): only onto the enemy's hidden Horse-square piece, and only with more revealed
      // Rooks than the opponent (1 > 0, 2 > 1)
      // step 22 (raidFreeOk, user 2026-12-07): a raid onto a hidden piece nobody can take back is a free capture
      const raidFree = p.raidFreeOk && mover.role === 'C' && target.hidden
        && !J.isSquareAttacked(boardAfter(state, m), m.to, J.opp(mover.side));
      // step 23 (raidOnlyFree, user 2026-12-07): no raid without the penalty except a free one, even with more Rooks
      const raidOk = p.raidOnlyFree ? raidFree : raidFree || (p.cannonRaidRookRule
        ? target.role === 'H' && revealedCount(state, mover.side, 'R') > revealedCount(state, J.opp(mover.side), 'R')
        : hasRevealedRook(state, mover.side) && poolStrength(state, J.opp(mover.side)) > poolStrength(state, mover.side))
        || (mover.role === 'C' && hiddenSwapOk(state, mover.side));
      if (mover.role === 'C' && target.hidden) {
        const hole = p.raidHoleMalus > 0 ? raidHoleCost(state, m) : 0;
        if (p.cannonRaidMalus > 0 && !raidOk) {
          if (!threatened) return p.cannonRaidMalus + hole;
          // chased (e.g. by a Horse): raiding is a way out, but if the Cannon can also step to a safe square
          // ("bình pháo vào giữa") keep part of the penalty – game report 2026-11-12, b7xb0 vs b7e7
          return hasSafeQuietMove(state, m.from) ? (p.cannonRaidMalus + hole) * p.cannonRaidChasedFactor : 0;
        }
        if (hole && !threatened) return hole;
      }
      if (threatened) return 0;
      if (mover.role === 'R' && p.hiddenRookCaptureMalus > 0) return p.hiddenRookCaptureMalus;
      return 0;
    }

    /**
     * Step 21 (book #24b "đấu cây giả"): a hidden Cannon may swap itself for an enemy hidden piece without the raid
     * penalty once we already have at least hiddenSwapAttackers revealed R/C/H and the enemy's hidden R/C/H are worth
     * at least hiddenSwapGap more than ours (our hidden piece is then probably weak, theirs probably strong).
     */
    function hiddenSwapOk(state, side) {
      if (!(p.hiddenSwapGap > 0)) return false;
      return bigPiecesOut(state, side) >= p.hiddenSwapAttackers
        && poolStrength(state, J.opp(side)) - poolStrength(state, side) >= p.hiddenSwapGap;
    }

    /**
     * Step 21 (book #15): the hole a hidden-Cannon raid leaves – raidHoleMalus per hidden piece of ours that the enemy
     * attacks after the raid and did not before (the Cannon no longer blocks the line / guards the wing), at most
     * raidHoleMax.
     */
    function raidHoleCost(state, m) {
      const side = state.board[m.from].side, enemy = J.opp(side), after = boardAfter(state, m);
      let extra = 0;
      for (let i = 0; i < 90; i++) {
        const q = state.board[i];
        if (!q || !q.hidden || q.side !== side || i === m.from) continue;
        if (J.isSquareAttacked(after, i, enemy) && !J.isSquareAttacked(state.board, i, enemy)) extra++;
      }
      return extra > 0 ? p.raidHoleMalus * Math.min(extra, p.raidHoleMax) : 0;
    }

    /**
     * earlyQuietMalus (2026-11-30): while more than earlyHiddenAbove hidden pieces are on the board, a quiet move of a
     * revealed piece (not a capture, not a check, not escaping) costs this much – reveal new pieces first.
     */
    function earlyQuietAdj(state, m) {
      if (!(p.earlyQuietMalus > 0) || state.board[m.to]) return 0;
      let hidden = 0;
      for (const pc of state.board) if (pc && pc.hidden) hidden++;
      if (hidden <= p.earlyHiddenAbove || isThreatened(state, m.from) || givesCheck(state, m)) return 0;
      return p.earlyQuietMalus;
    }

    function revealedCount(state, side, type) {
      let n = 0;
      for (const pc of state.board) if (pc && pc.side === side && !pc.hidden && pc.type === type) n++;
      return n;
    }

    /** Step 19: a quiet reveal of our hidden Rook / Cannon (they are worth more hidden) – unless it runs or checks. */
    function revealRoleMalus(state, m) {
      const role = state.board[m.from].role;
      const mal = role === 'R' ? p.revealRookMalus : role === 'C' ? p.revealCannonMalus : 0;
      if (!(mal > 0) || isThreatened(state, m.from) || givesCheck(state, m)) return 0;
      // step 23 (book #19, user 2026-12-07): get the second Rook out – our pool still has a Rook while the opponent has
      // more Rooks out than we do (opening / middlegame): revealing a hidden Rook-square piece is not penalised
      if (role === 'R' && p.secondRookFree) {
        const side = state.board[m.from].side;
        if ((state.pools[side].R || 0) > 0 && revealedCount(state, J.opp(side), 'R') > revealedCount(state, side, 'R')
            && E.gamePhase(state, w) !== 'endgame') return 0;
      }
      return mal;
    }

    /**
     * Step 19 (user, 2026-11-30): our revealed Horse / Cannon trades itself for an enemy hidden piece (the capture can
     * be taken back) only while the opponent still has a hidden Rook and either that piece is a Rook with probability
     * > tradeRookProb, or its turning out a Rook would be decisive (score ≤ −tradeDecisive after a tradeDecisiveDepth
     * search with the opponent to move). A revealed Rook never trades for a hidden piece. Free captures, a threatened
     * mover and checks are exempt.
     */
    function tradeHiddenAdj(state, m) {
      if (!(p.tradeHiddenMalus > 0)) return 0;
      const mover = state.board[m.from], target = state.board[m.to];
      if (!target || !target.hidden || !(mover.type === 'H' || mover.type === 'C' || mover.type === 'R')) return 0;
      const enemy = J.opp(mover.side);
      if (!J.isSquareAttacked(boardAfter(state, m), m.to, enemy)) return 0;          // free capture
      if (isThreatened(state, m.from) || givesCheck(state, m)) return 0;
      if (mover.type === 'R') return p.tradeHiddenMalus;
      const pool = state.pools[enemy], total = Object.values(pool).reduce((a, b) => a + b, 0);
      if (!(pool.R > 0)) return p.tradeHiddenMalus;
      if (pool.R / total > p.tradeRookProb) return 0;
      return rookDecisive(state, m.to) ? 0 : p.tradeHiddenMalus;
    }

    /**
     * The enemy hidden piece on sq turns out a Rook and the opponent moves: is that decisive for us? Compared with the
     * same search where the piece stays hidden, we must lose at least tradeDecisive MORE than the Rook's extra material
     * (Rook value − the hidden piece's expected value) – the Rook must do real damage (mate threat, fork…), not just
     * exist. (2026-12-01: an absolute threshold counted the Rook's own material and let a Cannon trade itself early.)
     */
    function rookDecisive(state, sq) {
      const enemy = J.opp(state.turn);
      const sub = (st) => {
        st.turn = enemy; st.rep = null; st.lastMove = null; st.result = null;
        const r = createSearcher(J, {
          ...ctx, history: [],
          params: { ...p, depth: p.tradeDecisiveDepth, tradeHiddenMalus: 0, hiddenKeepBonus: 0, debug: false, randomness: 0, maxNodes: 0, predictStop: false, easyMargin: 0, minDepth: 0 },
        }, w).think(st, Infinity);
        return -(r.score + (r.move && r.move._pen ? r.move._pen : 0));          // our score
      };
      const base = sub(J.cloneState(state));
      const st = J.cloneState(state);
      st.board[sq] = { ...st.board[sq], hidden: false, type: 'R' };
      st.pools[enemy].R--;
      const swing = E.typeValueAt(st, J, 'R', enemy, sq, E.gamePhase(state, w), w) - E.pieceValue(state, J, sq, w);
      return sub(st) - base <= -(swing + p.tradeDecisive);
    }

    /**
     * Step 13 (user, 2026-11-13): experts rarely move the King. Its first move off the start square (e9 / e0) is
     * penalised: forward (out of the back rank, e.g. recapturing on e8) a lot, sideways a little. Opening and
     * middlegame only, while the opponent still has a Rook or Cannon on the board or in its pool.
     */
    function kingLeaveMalus(state, m) {
      if (!(p.kingUpMalus > 0 || p.kingSideMalus > 0)) return 0;
      const side = state.board[m.from].side, home = J.idx(4, side === 'r' ? 9 : 0);
      if (m.from !== home || E.gamePhase(state, w) === 'endgame') return 0;
      const enemy = J.opp(side), pool = state.pools[enemy];
      let heavy = (pool.R || 0) + (pool.C || 0) > 0;
      for (let i = 0; i < 90 && !heavy; i++) {
        const pc = state.board[i];
        if (pc && pc.side === enemy && !pc.hidden && (pc.type === 'R' || pc.type === 'C')) heavy = true;
      }
      if (!heavy) return 0;
      return J.Y(m.to) === J.Y(m.from) ? p.kingSideMalus : p.kingUpMalus;
    }

    /**
     * Move m pushes our revealed Pawn on an edge file (a / i) forward from our river bank, while the enemy's hidden
     * edge Pawn still stands on its start square opposite (so the square we step onto is in its mouth).
     */
    function edgePawnStandoff(state, m) {
      const pc = state.board[m.from];
      if (!pc || pc.hidden || pc.type !== 'P') return false;
      const x = J.X(m.from), y = J.Y(m.from);
      // step 9: edge files only; step 16 (releaseControlAllFiles): any file (game report: e5→e4 into the hidden e3 Pawn)
      if ((!p.releaseControlAllFiles && x !== 0 && x !== 8) || J.X(m.to) !== x) return false;
      const red = pc.side === 'r';
      if (y !== (red ? 5 : 4) || J.Y(m.to) !== (red ? 4 : 5)) return false;
      const opp = state.board[J.idx(x, red ? 3 : 6)];
      return !!(opp && opp.hidden && opp.side !== pc.side && opp.role === 'P');
    }

    /**
     * "Phi pháo úp": a hidden Cannon leaping (without capturing) into the opponent's half. Fine if it turns out a
     * Rook/Cannon/Horse, a stranded weak piece otherwise → penalty × probability of a weak piece (A/E/P).
     */
    function cannonLeapMalus(state, m) {
      const mover = state.board[m.from];
      if (!(p.cannonLeapMalus > 0) || mover.role !== 'C' || isThreatened(state, m.from)) return 0;
      if (E.gamePhase(state, w) !== 'opening') return 0;              // opening only
      const y = J.Y(m.to);
      if (!(mover.side === 'r' ? y <= 4 : y >= 5)) return 0;     // stays in our half
      const pr = J.revealProbabilities(state, mover.side);
      if (p.cannonLeapByOutcome) {
        // step 21 (book #14 "chiết quân"): how bad each outcome is on the enemy side – an Advisor there still traps
        // enemy hidden pieces, a Horse / Elephant is stranded
        let s = 0;
        for (const t in pr) s += pr[t] * (CANNON_LEAP_W[t] || 0);
        return p.cannonLeapMalus * s;
      }
      return p.cannonLeapMalus * ((pr.A || 0) + (pr.E || 0) + (pr.P || 0));
    }

    /** Can the piece on `from` make a non-capturing legal move to a square the opponent does not attack? */
    function hasSafeQuietMove(state, from) {
      const enemy = J.opp(state.board[from].side);
      for (const mv of J.getLegalMovesFrom(state, from)) {
        if (state.board[mv.to]) continue;
        const b2 = state.board.slice();
        b2[mv.to] = b2[mv.from]; b2[mv.from] = null;
        if (!J.isSquareAttacked(b2, mv.to, enemy)) return true;
      }
      return false;
    }

    /**
     * "Gác Tượng/Mã chăn Pháo": an enemy Cannon attacks one of our hidden Rooks (role R); a quiet reveal move that
     * puts a second piece in the Cannon's line (so the Rook is no longer attacked) gets a bonus (negative penalty).
     * Without it the bot often sees the blocker as "revealing into the Cannon's mouth" and plays elsewhere.
     */
    function guardBonus(state, m) {
      if (!(p.guardRookBonus > 0)) return 0;
      const side = state.board[m.from].side, enemy = J.opp(side);
      const rooks = [];
      for (let i = 0; i < 90; i++) {
        const pc = state.board[i];
        if (pc && pc.hidden && pc.side === side && pc.role === 'R' && i !== m.from && revealedCannonAttacks(state.board, i, enemy)) rooks.push(i);
      }
      if (!rooks.length) return 0;
      const b2 = state.board.slice();
      b2[m.to] = b2[m.from]; b2[m.from] = null;
      return rooks.some((i) => !revealedCannonAttacks(b2, i, enemy)) ? -p.guardRookBonus : 0;
    }

    /**
     * "Cản mã": the opponent has a revealed Horse that can jump into our half; a hidden Pawn reveal that blocks one
     * of its legs (fewer squares it can reach in our half) gets a bonus. Opening habit: block it with a Pawn at once.
     */
    function horseBlockBonus(state, m) {
      if (!(p.horseBlockBonus > 0) || state.board[m.from].role !== 'P') return 0;
      const side = state.board[m.from].side;
      const before = enemyHorseReach(state.board, side);
      if (!before.n) return 0;
      const b2 = state.board.slice();
      b2[m.to] = b2[m.from]; b2[m.from] = null;
      const after = enemyHorseReach(b2, side);
      // only a real block: fewer entry squares AND the Horse can no longer take anything of ours in our half
      // (blocking one jump while it still eats a Pawn elsewhere is not "cản mã" – game report 2026-11-12, a6a5)
      return after.n < before.n && !after.captures ? -p.horseBlockBonus : 0;
    }

    /** Squares in `side`'s half that the opponent's revealed Horses can jump to; captures = how many hold our piece. */
    function enemyHorseReach(board, side) {
      let n = 0, captures = 0;
      for (let i = 0; i < 90; i++) {
        const pc = board[i];
        if (!pc || pc.hidden || pc.side === side || pc.type !== 'H') continue;
        for (const t of J.pseudoTargets(board, i)) {
          const y = (t / 9) | 0;
          if (side === 'r' ? y >= 5 : y <= 4) { n++; if (board[t]) captures++; }
        }
      }
      return { n, captures };
    }

    /** Is square sq attacked by a revealed Cannon of `by`? (exactly one screen on the file/rank) */
    function revealedCannonAttacks(board, sq, by) {
      const x = sq % 9, y = (sq / 9) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let nx = x + dx, ny = y + dy, screen = false;
        while (nx >= 0 && nx < 9 && ny >= 0 && ny < 10) {
          const q = board[ny * 9 + nx];
          if (q) {
            if (screen) { if (q.side === by && !q.hidden && q.type === 'C') return true; break; }
            screen = true;
          }
          nx += dx; ny += dy;
        }
      }
      return false;
    }

    // ── Step 12: revealed-strength balance (user's experience, 2026-11-13) ──────────────────────────────
    //  1. reveal the Pawn row first whenever it is safe (behind / equal)
    //  2. behind in revealed strength → reveal more pieces (back rank too) instead of playing the revealed ones
    //  3. ahead → play the revealed pieces and keep the enemy's hidden pieces from revealing safely
    //  4. equal → reveal and control, the search decides
    //  6. a revealed enemy Rook hitting our hidden piece on a back-rank Advisor square next to the King → reveal
    //     that piece (or block the line) – game 2026-11-13, the d-file doubled Rooks took d9

    /** 'behind' | 'ahead' | 'equal' for the side to move, or null (rules off / endgame / nothing left to reveal). */
    function balanceMode(state) {
      if (!(p.strengthGap > 0) || E.gamePhase(state, w) === 'endgame') return null;
      const side = state.turn;
      const d = revealedStrength(J, state, side) - revealedStrength(J, state, J.opp(side));
      if (d <= -p.strengthGap) return hasHidden(state, side) ? 'behind' : null;
      return d >= p.strengthGap ? 'ahead' : 'equal';
    }

    /** Squares of `side`'s hidden pieces that have moves but every target is attacked (cannot reveal safely). */
    function trappedHidden(board, side) {
      const map = new Uint8Array(90), out = [];
      J.attackMap(board, J.opp(side), map);
      for (let i = 0; i < 90; i++) {
        const pc = board[i];
        if (!pc || !pc.hidden || pc.side !== side) continue;
        const t = J.pseudoTargets(board, i);
        if (t.length && t.every((sq) => map[sq])) out.push(i);
      }
      return out;
    }

    /** Expected change of the number of enemy hidden pieces that cannot reveal safely (a captured one stays counted). */
    function controlDelta(state, m, before) {
      const enemy = J.opp(state.turn), target = state.board[m.to];
      const base = before.length - (target && target.hidden && before.includes(m.to) ? 1 : 0);
      let ev = 0;
      for (const o of outcomes(state, J, m)) {
        const next = J.makeMove(state, m, { ...(o.opts || {}), fast: true });
        ev += o.prob * trappedHidden(next.board, enemy).length;
      }
      return ev - base;
    }

    /** Does the move attack the enemy King (a hidden piece by its role)? */
    function givesCheck(state, m) {
      const enemy = J.opp(state.turn), b2 = boardAfter(state, m), k = J.kingSquare(b2, enemy);
      return k >= 0 && J.isSquareAttacked(b2, k, state.turn);
    }

    /** Revealing on m.to is safe: not attacked, or defended and no revealed enemy Pawn/Advisor/Elephant attacks it. */
    function safeLanding(state, m) {
      const side = state.turn, enemy = J.opp(side), b2 = boardAfter(state, m);
      if (!J.isSquareAttacked(b2, m.to, enemy)) return true;
      if (!J.isSquareAttacked(b2, m.to, side)) return false;
      for (let i = 0; i < 90; i++) {
        const q = b2[i];
        if (q && q.side === enemy && !q.hidden && (q.type === 'P' || q.type === 'A' || q.type === 'E')
            && J.pseudoTargets(b2, i).includes(m.to)) return false;
      }
      return true;
    }

    /** Our hidden pieces on a back-rank Advisor square next to our King, attacked directly by a revealed enemy Rook. */
    function exposedPalaceHidden(board, side) {
      const enemy = J.opp(side), y = side === 'r' ? 9 : 0, k = J.kingSquare(board, side);
      if (k < 0) return 0;
      let n = 0;
      for (const x of [3, 5]) {
        const sq = J.idx(x, y), pc = board[sq];
        if (!pc || !pc.hidden || pc.side !== side) continue;
        if (Math.abs(J.X(k) - x) > 1 || Math.abs(J.Y(k) - y) > 1) continue;
        if (revealedRookAttacks(board, sq, enemy)) n++;
      }
      return n;
    }

    /** Is sq attacked by a revealed Rook of `by` (first piece on a file/rank line)? */
    function revealedRookAttacks(board, sq, by) {
      const x = sq % 9, y = (sq / 9) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let nx = x + dx, ny = y + dy;
        while (nx >= 0 && nx < 9 && ny >= 0 && ny < 10) {
          const q = board[ny * 9 + nx];
          if (q) { if (q.side === by && !q.hidden && q.type === 'R') return true; break; }
          nx += dx; ny += dy;
        }
      }
      return false;
    }

    /** Root penalty (> 0) or bonus (< 0) from the step-12 rules for our move m. */
    function balanceAdj(state, m, mode, trapped0) {
      const mover = state.board[m.from], target = state.board[m.to], side = mover.side;
      let adj = 0;
      // rule 6 (any phase): reveal the hidden piece next to the King that a Rook hits, or block the line
      if (p.palaceGuardBonus > 0 && mover.hidden && !target) {
        const before = exposedPalaceHidden(state.board, side);
        if (before && exposedPalaceHidden(boardAfter(state, m), side) < before) adj -= p.palaceGuardBonus;
      }
      if (!mode) return adj;
      // rule 1: the Pawn row first (a hidden piece there always moves as a Pawn)
      if (mode !== 'ahead' && p.pawnRowRevealBonus > 0 && mover.hidden && !target
          && J.Y(m.from) === (side === 'r' ? 6 : 3) && safeLanding(state, m)) adj -= p.pawnRowRevealBonus;
      // common exemptions: taking a big revealed piece, the mover is in danger, the move gives check
      if (target && !target.hidden && (target.type === 'R' || target.type === 'C' || target.type === 'H')) return adj;
      if (isThreatened(state, m.from) || givesCheck(state, m)) return adj;
      // rule 2: behind → reveal instead of playing the revealed pieces
      if (mode === 'behind' && !mover.hidden) {
        if (!target) adj += p.behindQuietMalus;
        else if (target.hidden || target.type === 'P') adj += p.behindCaptureMalus;
      }
      // rule 3: ahead → no back-rank reveals, play the revealed pieces
      if (mode === 'ahead' && mover.hidden && !target && mover.role !== 'P') adj += p.aheadRevealMalus;
      // rules 3 + 4: keep the enemy's hidden pieces from revealing
      const cb = mode === 'ahead' ? p.controlBonus : mode === 'equal' ? p.controlBonus * p.controlEqualFactor : 0;
      if (cb > 0 && trapped0) adj -= cb * controlDelta(state, m, trapped0);
      return adj;
    }

    /**
     * Should iterative deepening stop after this iteration (time-based search only)? Default: when 45% of the time is
     * used. Eco params (step 15, all off by default – less CPU per move, e.g. on phones):
     *  - predictStop: predict the next iteration's cost (this one × the growth factor of the last two, clamped
     *    [3, 20], 8 when unknown, × predictSafety – predictSafetyLate with ≤ latePieces pieces on the board) and do not start it if it would not finish within the time / node budget – instead of
     *    starting an iteration that will be cut (its partial result rarely changes the move)
     *  - maxNodes: node budget per move (also a hard cap, see checkTime) – the same work on every device
     *  - easyMargin: from depth easyMinDepth on, stop when the best move is at least this much (Pawns) better than every
     *    other root move (their scores are upper bounds after alpha narrowing, so the margin is guaranteed)
     */
    function stopAfterIteration(depth, iter, prevIter, iterScore, rootMoves, iterBest) {
      if (depth < p.minDepth) return false;                  // always finish this depth (the hard caps still apply)
      const elapsed = ctx.now() - t0Think;
      if (p.easyMargin > 0 && depth >= p.easyMinDepth && rootMoves.length > 1) {
        let second = -INF;
        for (const m of rootMoves) if (m !== iterBest && m._s > second) second = m._s;
        if (iterScore - second >= p.easyMargin) return true;
      }
      if (p.predictStop || p.maxNodes > 0) {
        let growth = prevIter && prevIter.nodes > 0 ? iter.nodes / prevIter.nodes : 8;
        growth = Math.min(20, Math.max(3, growth)) * safetyNow;          // deeper iterations tend to grow faster
        if (nodeBudget > 0 && totalNodesThink() + iter.nodes * growth > nodeBudget) return true;
        if (p.predictStop) return elapsed + iter.ms * growth > timeBudget;
      }
      return elapsed > timeBudget * 0.45;                    // next iteration unlikely to finish
    }
    let botSide = ctx.side || 'r', keepBase = 0;
    let t0Think = 0, timeBudget = 0, totalNodesThink = () => nodes, nodeBudget = 0, safetyNow = p.predictSafety;

    // ── Step 16 (user, 2026-11-18 game reports): pháo trống, tượng nhòm tâm, releasing hidden pieces, wasted moves ──

    /**
     * Facts about the position needed by the step-16 root rules (null when all are off or we are in check):
     *  cannon – an enemy revealed Cannon on our King's file, at most 2 of our pieces between them in our half, and the
     *           square in front of our King empty → { files: squares of the file between (our half, empty) }
     *  eyes   – enemy revealed Elephants in our half aiming at our palace centre through an empty eye, once our Pawn
     *           row has no hidden piece left that can be revealed safely → [{ sq, eye }]
     */
    function step16Context(state, moves) {
      if (J.isInCheck(state)) return null;
      const side = state.turn, enemy = J.opp(side), b = state.board, phase = E.gamePhase(state, w);
      const ctx16 = { cannon: null, eyes: [], phase, history: ctx.history || [] };
      const k = J.kingSquare(b, side);
      if (p.antiEmptyCannonBonus > 0 && k >= 0) {
        const x = J.X(k), dir = side === 'r' ? -1 : 1, front = k + dir * 9, fy = J.Y(front);
        const frontOk = (side === 'r' ? fy >= 7 : fy <= 2) && !b[front];
        let ours = 0, files = [];
        for (let y = J.Y(k) + dir; y >= 0 && y < 10; y += dir) {
          const sq = J.idx(x, y), pc = b[sq];
          const ownHalf = side === 'r' ? y >= 5 : y <= 4;
          if (!pc) { if (ownHalf) files.push(sq); continue; }
          if (pc.side === enemy && !pc.hidden && pc.type === 'C') { if (frontOk && ours <= 2) ctx16.cannon = { files: new Set(files) }; break; }
          // step 23 (game 2026-12-07 #37): an enemy piece between is not "pháo trống" – a piece we put in front of the
          // King would only become the screen of a Cannon check once that enemy piece moves
          if (pc.side === enemy && p.antiEmptyEnemyStop) break;
          if (pc.side === side && ownHalf) ours++;
        }
      }
      if (p.antiEyeBonus > 0) {
        const pawnRow = side === 'r' ? 6 : 3;
        const pending = moves.some((m) => b[m.from].hidden && J.Y(m.from) === pawnRow && !b[m.to] && safeLanding(state, m));
        if (!pending) {
          const pc = J.idx(4, side === 'r' ? 8 : 1);
          for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const ex = 4 + 2 * dx, ey = J.Y(pc) + 2 * dy;
            if (ex < 0 || ex > 8 || ey < 0 || ey > 9) continue;
            const sq = J.idx(ex, ey), el = b[sq], eye = J.idx(4 + dx, J.Y(pc) + dy);
            if (el && el.side === enemy && !el.hidden && el.type === 'E' && !b[eye]) ctx16.eyes.push({ sq, eye });
          }
        }
      }
      ctx16.advisor = p.advisorGuardBonus > 0 || p.advisorDefendBonus > 0 || p.advisorRevealMalus > 0 ? advisorDangers(state) : [];
      return ctx16;
    }

    // ── Step 17 (user, 2026-11-20): keeping the hidden piece on an Advisor square (replaces palaceGuardBonus) ──
    /**
     * Our hidden pieces on a back-rank Advisor square (d9/f9 for Black) that are really in danger:
     *  (a) two enemy revealed Rooks can double on that file (one already hits the square, the other is on the file
     *      behind it or reaches the file in one move), or
     *  (b) one enemy Rook hits it (or reaches the file in one move with a clear line to it) and the enemy King stands on
     *      that file or can step onto it ("xuất mặt Tướng"), with nothing else between – our King then cannot
     *      recapture (flying general).
     * One Rook alone, or two Rooks that cannot double, is not a danger. → [{ sq, x, wing: [squares], corner }]
     */
    function advisorDangers(state) {
      const b = state.board, side = state.turn, enemy = J.opp(side), out = [];
      const y0 = side === 'r' ? 9 : 0, dir = side === 'r' ? -1 : 1;
      const rooks = [];
      for (let i = 0; i < 90; i++) { const q = b[i]; if (q && q.side === enemy && !q.hidden && q.type === 'R') rooks.push(i); }
      if (!rooks.length) return out;
      const ek = J.kingSquare(b, enemy);
      for (const x of [3, 5]) {
        const sq = J.idx(x, y0), pc = b[sq];
        if (!pc || !pc.hidden || pc.side !== side) continue;
        // pieces on the file going away from the square: enemy Rooks met with only enemy Rooks before them
        let onFile = 0;
        for (let y = y0 + dir; y >= 0 && y < 10; y += dir) {
          const q = b[J.idx(x, y)];
          if (!q) continue;
          if (q.side === enemy && !q.hidden && q.type === 'R') { onFile++; continue; }
          break;
        }
        // Rooks that can step onto the file (along their rank) with a clear line from there to the square
        const reach = rooks.filter((r) => {
          const rx = J.X(r), ry = J.Y(r);
          if (rx === x) return false;
          for (let xx = rx + Math.sign(x - rx); xx !== x; xx += Math.sign(x - rx)) if (b[J.idx(xx, ry)]) return false;
          if (b[J.idx(x, ry)]) return false;
          for (let y = y0 + dir; y !== ry; y += dir) { const q = b[J.idx(x, y)]; if (q && !(q.side === enemy && !q.hidden && q.type === 'R')) return false; }
          return true;
        }).length;
        const hits = onFile > 0 || reach > 0;
        let danger = (onFile >= 2) || (onFile >= 1 && reach >= 1);
        if (!danger && hits && ek >= 0) {
          // enemy King on the file, or one step from it (its palace square there is empty): flying general
          const ky = J.Y(ek), kx = J.X(ek);
          const kingOn = kx === x || (Math.abs(kx - x) === 1 && !b[J.idx(x, ky)]);
          if (kingOn) {
            let others = 0;
            for (let y = y0 + dir; y !== ky; y += dir) { const q = b[J.idx(x, y)]; if (q && !(q.side === enemy && !q.hidden && q.type === 'R')) others++; }
            danger = others === 0;
          }
        }
        if (danger) out.push({ sq, x, wing: x === 3 ? [J.idx(1, y0), J.idx(2, y0)] : [J.idx(7, y0), J.idx(6, y0)], corner: J.idx(x === 3 ? 0 : 8, y0) });
      }
      return out;
    }

    /** Is sq defended by a piece of `side` other than its King? */
    function defendedWithoutKing(board, sq, side) {
      const k = J.kingSquare(board, side), b2 = board.slice();
      if (k >= 0) b2[k] = null;
      return J.isSquareAttacked(b2, sq, side);
    }

    function advisorAdj(state, m, dangers) {
      const b = state.board, mover = b[m.from], target = b[m.to], side = mover.side;
      let adj = 0;
      for (const d of dangers) {
        // never volunteer the hidden piece itself (it may not be an Advisor – smothered-mate risk)
        if (m.from === d.sq) { adj += p.advisorRevealMalus; continue; }
        // reveal the hidden Horse / Elephant of that wing so that the hidden corner Rook guards the square
        if (mover.hidden && !target && d.wing.includes(m.from) && (mover.role === 'H' || mover.role === 'E')) {
          const corner = b[d.corner];
          if (corner && corner.hidden && corner.side === side && corner.role === 'R') {
            const b2 = boardAfter(state, m);
            const clear = d.wing.every((w) => !b2[w]);
            adj -= p.advisorGuardBonus * (clear ? 1 : 0.5);
            continue;
          }
        }
        // a revealed piece coming to defend the square
        if (!mover.hidden && !defendedWithoutKing(b, d.sq, side) && defendedWithoutKing(boardAfter(state, m), d.sq, side)) adj -= p.advisorDefendBonus;
      }
      return adj;
    }

    /** Root bonus (< 0) / penalty (> 0) of the step-16 rules for our move m. */
    function step16Adj(state, m, c) {
      const b = state.board, mover = b[m.from], target = b[m.to], side = mover.side, enemy = J.opp(side);
      const kind = mover.hidden ? mover.role : mover.type;
      let adj = c.advisor && c.advisor.length ? advisorAdj(state, m, c.advisor) : 0;
      // Luật 1 – pháo trống coming: put an Advisor / Elephant on the King's file in front of it, even onto a square the
      // enemy attacks (when the Cannon then checks, one more piece can block: pháo đầu instead of pháo trống)
      if (c.cannon && !target && (kind === 'A' || kind === 'E') && c.cannon.files.has(m.to)) adj -= p.antiEmptyCannonBonus;
      // Luật 2 – tượng nhòm tâm: chase the Elephant (new attack on it from a safe square) or block its eye (safely)
      if (c.eyes.length && !target) {
        let chase = false, block = false;
        const b2 = boardAfter(state, m);
        for (const e of c.eyes) {
          if (m.to === e.eye) block = true;
          else if (!J.isSquareAttacked(b, e.sq, side) && J.isSquareAttacked(b2, e.sq, side)) chase = true;
        }
        if ((chase || block) && safeLanding(state, m)) adj -= p.antiEyeBonus + (chase && mover.hidden && mover.role === 'H' ? p.antiEyeHorseExtra : 0);
      }
      // step 23 (user 2026-12-07, games 2026-12-07): a quiet check or a move straight back to the square our previous
      // move came from, by a revealed piece that is not escaping – mild tie-breakers against aimless checks/shuffles
      if (!target && !mover.hidden && kind !== 'K' && (p.quietCheckMalus > 0 || p.backForthMalus > 0) && !isThreatened(state, m.from)) {
        if (p.quietCheckMalus > 0 && givesCheck(state, m)) adj += p.quietCheckMalus;
        const hh = c.history;
        if (p.backForthMalus > 0 && hh.length >= 2 && hh[hh.length - 2].to === m.from && hh[hh.length - 2].from === m.to) adj += p.backForthMalus;
      }
      if (c.phase === 'endgame' || target || kind === 'K') return adj;
      if (mover.hidden || isThreatened(state, m.from) || givesCheck(state, m)) return adj;
      // the same revealed piece moving again and again (our previous move ended on m.from)
      const h = c.history;
      // step 26 (user 2026-12-08): only in the opening (in the middlegame a piece may need several moves for an attack)
      if (p.repeatMoveMalus > 0 && !(p.repeatOpeningOnly && c.phase !== 'opening') && h.length >= 2 && h[h.length - 2].to === m.from) {
        const third = h.length >= 4 && h[h.length - 4].to === h[h.length - 2].from;
        adj += third ? p.repeatMoveMalus3 : p.repeatMoveMalus;
      }
      // a revealed Advisor / Elephant wandering into the enemy half without capturing
      if (p.aeAdventureMalus > 0 && (kind === 'A' || kind === 'E')) {
        const y = J.Y(m.to);
        if (side === 'r' ? y <= 4 : y >= 5) adj += p.aeAdventureMalus;
      }
      return adj;
    }

    /** Releasing enemy hidden pieces we keep from revealing safely (when the step-12 control rule is off: behind / endgame). */
    function releaseAdj(state, m, trapped) {
      const target = state.board[m.to];
      if (target && !target.hidden && (target.type === 'R' || target.type === 'C' || target.type === 'H')) return 0;
      if (isThreatened(state, m.from) || givesCheck(state, m)) return 0;
      const d = controlDelta(state, m, trapped);
      return d < 0 ? -d * p.releaseMalus : 0;
    }

    /** Iterative deepening. Returns { move, score, depth, nodes }. */
    function think(state, timeMs) {
      const t0 = ctx.now();
      t0Think = t0; timeBudget = timeMs; botSide = state.turn;
      keepBase = keepCount(state);
      // late middlegame / endgame (few pieces): predict the next iteration less cautiously – one more ply matters
      // most there and nodes are cheap (game 2026-11-27 #85: depth 9 fitted the budget, the ×1.5 forecast said no)
      safetyNow = p.predictSafetyLate > 0 && state.board.filter(Boolean).length <= p.latePieces ? p.predictSafetyLate : p.predictSafety;
      deadline = p.depth > 0 ? Infinity : t0 + timeMs;
      const maxDepth = p.depth > 0 ? p.depth : p.maxDepth;
      let rootMoves = orderMoves(state, J.getLegalMoves(state));
      // step 16 root rules (computed on all moves first: their moves must survive the root pruning)
      const s16 = step16Context(state, rootMoves);
      for (const m of rootMoves) m._s16 = s16 ? step16Adj(state, m, s16) : 0;
      // Root pruning: keep only the top revealTopKRoot (non-capturing) reveal moves by priority
      const mode = balanceMode(state);
      const keepAll = (p.keepThreatened && poolBig(state, state.turn) >= p.keepThreatenedMinBig && hasThreatenedHidden(J, state, state.turn))
        || (mode === 'behind' && p.behindNoRootPrune);
      if (p.revealTopKRoot > 0 && !J.isInCheck(state) && !keepAll) {
        let seen = 0;
        // hangPrune: a reveal that gives the piece away is still searched at the root but takes no place among the top K
        const kept = rootMoves.filter((m) => state.board[m.to] || !state.board[m.from].hidden || m._s16 < 0
          || (p.hangPrune && p.hangFreeSlot && hangingMove(J, state, m)) || ++seen <= p.revealTopKRoot
          || (p.checkRevealKeep && givesCheck(state, m)));        // step 26: checking reveals are always searched
        if (kept.length) rootMoves = kept;
      }
      const rootInCheck = J.isInCheck(state);
      const trapped0 = mode ? trappedHidden(state.board, J.opp(state.turn)) : null;
      const trappedAll = !rootInCheck && p.releaseMalus > 0 && (mode === 'behind' || mode === null) ? trappedHidden(state.board, J.opp(state.turn)) : null;
      for (const m of rootMoves) {
        m._pen = rootInCheck ? 0 : +(styleMalus(state, m) + balanceAdj(state, m, mode, trapped0) + m._s16
          + (trappedAll ? releaseAdj(state, m, trappedAll) : 0)).toFixed(6);
      }
      let best = { move: rootMoves[0], score: 0, depth: 0 };
      if (rootMoves.length === 1) return { ...best, nodes };
      let lastScores = null;                                 // [move, score] of the last completed iteration
      // The tree below the root runs on the fast mutable position (lib/fastpos.js + lib/fastsearch.js) – same moves,
      // scores and node counts, several times faster. fast=false (or a feature it lacks) keeps the engine-state search.
      const FS = Bots.lib.fastsearch, FP = Bots.lib.fastpos;
      const tree = p.fast && FS && FP && !FS.unsupportedParams(p) && !FP.unsupportedWeights(w)
        && J._zobrist && J.kingSquare(state.board, 'r') >= 0 && J.kingSquare(state.board, 'b') >= 0
        ? FS.createFastTree(J, ctx, w, state, TIMEOUT, botSide, keepBase) : null;
      // eco (step 15): hard node cap – the iteration in progress is cut like a timeout
      // the node budget is a CPU budget: endgame nodes are cheaper (fewer pieces), so the same CPU buys more of them
      nodeBudget = p.maxNodes > 0 ? Math.round(p.maxNodes * ((p.nodeScale && p.nodeScale[E.gamePhase(state, w)]) || 1)) : 0;
      if (p.depth <= 0 && nodeBudget > 0) { nodeLimit = nodeBudget; if (tree) tree.setNodeLimit(nodeBudget); }
      if (tree) tree.setDeadline(deadline);
      const usedNodes = () => (tree ? tree.nodes() : nodes);
      totalNodesThink = usedNodes;
      let prevIter = null;                                   // { nodes, ms } of the iteration before the last one
      let lastAlive = null;                                  // best move of the last iteration that did not see us lost
      const value = (m, a, b, depth, child, probe) => (tree ? tree.rootValue(m, a, b, depth) : moveValue(state, m, a, b, child, probe));

      for (let depth = 1; depth <= maxDepth; depth++) {
        let alpha = -INF, iterBest = null, iterScore = -INF, searched = 0;
        const iterStartNodes = usedNodes(), iterStartMs = ctx.now();
        try {
          const child = (next, a, b) => search(next, depth - 1, a, b, 1, false);
          const probe = depth - 1 <= 0
            ? (next) => qProbe(next, 0)
            : (next) => search(next, depth - 1, -INF, INF, 1, true);
          for (const m of rootMoves) {
            let v;
            const pen = m._pen;                            // style penalty: the move must be this much better
            if (p.pvs && searched > 0) {
              v = value(m, alpha + pen, alpha + pen + NULL_WINDOW, depth, child, probe) - pen;
              if (v > alpha) v = value(m, alpha + pen, INF, depth, child, probe) - pen;
            } else {
              v = value(m, alpha + pen, INF, depth, child, probe) - pen;
            }
            m._s = v;
            searched++;
            // (alpha + pen) - pen can come out 1 ulp above alpha: a move that only failed low (its value is an upper
            // bound equal to alpha) must not overtake the real best move – game 2026-11-23 #56 lost a Rook that way
            if (v > iterScore + p.rootEps) { iterScore = v; iterBest = m; }
            if (v > alpha && !p.randomness && !p.debug) alpha = v;     // randomness: keep a full window → exact scores
          }
        } catch (e) {
          if (e !== TIMEOUT) throw e;
          // the previous best move is searched first; a move that already beat it at the new depth can be used
          if (iterBest && searched > 1 && iterBest !== best.move) best = { move: iterBest, score: iterScore, depth: depth - 1, partial: true };
          break;
        }
        best = { move: iterBest, score: iterScore, depth };
        if (iterScore > -(BOUND - 0.5)) lastAlive = { move: iterBest, depth };
        if (p.randomness || p.debug) lastScores = rootMoves.map((m) => [m, m._s]);
        // best move first for the next iteration
        rootMoves.sort((a, b) => (b === iterBest) - (a === iterBest) || b._s - a._s);
        if (Math.abs(iterScore) > MATE_ZONE) break;                 // mate found
        if (p.depth <= 0) {
          const iter = { nodes: usedNodes() - iterStartNodes, ms: ctx.now() - iterStartMs };
          if (stopAfterIteration(depth, iter, prevIter, iterScore, rootMoves, iterBest)) break;
          prevIter = iter;
        }
      }
      // lostFallback (2026-12-01): deeper iterations see every move lost (clamped at −chanceBound or mated) and can no
      // longer tell a long resistance from giving up (game 2026-12-01 #73: Xe i9→d9 thrown away while Sĩ e2→d1 held
      // longer) – play the best move of the last iteration that still told them apart
      if (p.lostFallback && best.score <= -(BOUND - 0.5) && lastAlive && lastAlive.move !== best.move) {
        best = { ...best, move: lastAlive.move, lostFallback: lastAlive.depth };
      }
      if (p.debug && lastScores) best.root = lastScores.map(([m, sc]) => ({ from: m.from, to: m.to, score: +sc.toFixed(2), pen: m._pen }));
      if (p.randomness && lastScores && Math.abs(best.score) < MATE_ZONE) best = pickRandomized(best, lastScores);
      return { ...best, nodes: tree ? tree.nodes() : nodes };
    }

    return { think, stats: () => ({ nodes }) };
  }

  function thinkTime(state, ctx, w) {
    const p = ctx.params;
    const phase = E.gamePhase(state, w);
    const base = Math.min(ctx.timeBudgetMs || 1000, p.maxTimeMs);
    return Math.max(20, base * p.timeScale * (p.phaseTime[phase] || 1));
  }

  // step 23 (user 2026-12-07, after the games of 2026-12-07) – on in every bot of "Đấu với máy"
  const STEP23_ON = { antiEmptyEnemyStop: true, quietCheckMalus: 0.3, backForthMalus: 0.3, raidOnlyFree: true, secondRookFree: true,
    // step 26 (user 2026-12-09, game 2026-12-09): checking reveals never pruned; repeat-move malus in the opening only
    checkRevealKeep: true, repeatOpeningOnly: true };
  Bots.register({
    id: 'search',
    name: 'Bot tìm kiếm',
    description: 'Nhìn trước nhiều nước (alpha-beta + kỳ vọng khi lật quân + tìm tiếp khi đổi quân), đào sâu dần theo thời gian.',
    params: {
      // about 4 s per move in the opening (to search deeper there), 3 s in the middlegame and endgame
      depth: 0, maxDepth: 30, maxTimeMs: 4000, timeScale: 1,
      phaseTime: { opening: 1, middlegame: 0.75, endgame: 0.75 },
      rootEps: 1e-6, lostFallback: true, earlyQuietMalus: 0.4, earlyHiddenAbove: 20, hangPrune: true, hangFreeSlot: true, qDepth: 6, qHiddenPly: 1, qCheckPly: 2, deltaMargin: 2, chanceBound: 30, probe: true, tt: true, ttSize: 500000,
      nullMove: true, nullR: 2, nullMinDepth: 3, lmr: true, lmrMinDepth: 2, lmrAfter: 4, pvs: false, repetition: true,
      openingOrder: true, revealTopK: 4, revealTopKRoot: 8, randomness: 0, drawThreshold: -0.5,
      ttKeep: false, qRevealUnknown: false,
      fast: true,           // tree search on the fast mutable position (lib/fastsearch.js); false = engine states (reference)
      maxNodes: 0, predictStop: false, predictSafety: 1.5, predictSafetyLate: 1.2, latePieces: 20, easyMargin: 0, easyMinDepth: 3, minDepth: 0, nodeScale: null,   // eco (step 15): off here, on in level-4 ("Đấu với máy")
      revealSkipRoles: '', revealTopKDeveloped: 0, developedCount: 3, pawnOrder: 'edge', keepThreatened: true, keepThreatenedMinBig: 3,
      hiddenTrapped: 0.3,   // evaluation weight (bots/lib/eval.js): penalty per own hidden piece that cannot be revealed safely
      horseReach: 0,        // evaluation weight (off: lost in the arena at 0.3); replaced by the root horseBlockBonus
      cannonRaidMalus: 1.5, cannonRaidChasedFactor: 0.5, hiddenRookCaptureMalus: 1.5,   // expert habits at the root (step 7, not arena-tested yet)
      developFirstMalus: 0, developFirstQuietMalus: 0, guardRookBonus: 2, horseBlockBonus: 1.5,
      // step 8 evaluation weights (bots/lib/eval.js): Horse check threats, pháo đầu / pháo trống, own Cannon in the
      // centre in the opening. Pháo giác (bottomCannon) stays off – it lost in the arena (45%)
      horseCheckThreat: 0.4, cannonFacingKing: 0.5, cannonEmptyFile: 0.8, centralCannon: 0.3,
      releaseControlMalus: 1, cannonLeapMalus: 1,   // step 9 (user's experience, not arena-tested yet)
      // step 12: revealed-strength balance (user's experience; replaces developFirst*, which is the narrow case
      // "we have nothing out, the opponent has a Rook")
      strengthGap: 3, pawnRowRevealBonus: 0.4, behindQuietMalus: 1, behindCaptureMalus: 0.5, behindNoRootPrune: false,   // no-prune: 0.5 s arena 0–6 (too slow)
      aheadRevealMalus: 0.3, controlBonus: 0.4, controlEqualFactor: 0.5, palaceGuardBonus: 0,   // rule 6: off since step 17
      kingUpMalus: 1, kingSideMalus: 0.3,   // step 13: the King's first move off its start square (user)
      // step 16 (user, 2026-11-18): see step16Adj / releaseAdj / attacksPalace and the eval weights
      antiEmptyCannonBonus: 3.5, antiEyeBonus: 0.6, antiEyeHorseExtra: 0.2,   // 3.5 since step 17 (was 2.5 + palaceGuardBonus 1)
      cannonFacingKingAway: 0.5, cannonFile2: 0.25, palaceCenterControlled: 0.5,
      releaseControlAllFiles: true, releaseMalus: 0.6, repeatMoveMalus: 0.3, repeatMoveMalus3: 0.6, aeAdventureMalus: 0.5,
      lmrPalaceExempt: true,
      // step 17 (user, 2026-11-20): keep the hidden piece on an Advisor square only against a real threat (doubled
      // Rooks / Rook + enemy King on the file); replaces palaceGuardBonus (rule 6 of step 12)
      advisorGuardBonus: 0.8, advisorDefendBonus: 0.4, advisorRevealMalus: 0.5,
      // step 19 (user, 2026-11-30): keep hidden pieces, value them by what they can still do (eval terms: see eval.js)
      hiddenRookBonus: 1.5, hiddenRookBonusEnd: 0.5, hiddenCannonBonus: 0.75, hiddenCannonBonusEnd: 0.25,
      blockedPawnValue: 1, advisorBlocked1: 0.5, advisorBlocked2: 1.5, advisorBlocked3: 2.5,
      // cannonRaidRookRule and hiddenKeepBonus (0.3) are implemented but off: with them the package lost in the arena
      // (≈ 36–47% vs search-v16), without them 51.7% – see CLAUDE.md step 19; `search-v19-full` has everything on
      revealRookMalus: 1, revealCannonMalus: 0.5, cannonRaidRookRule: false,
      tradeHiddenMalus: 1.5, tradeRookProb: 1 / 3, tradeDecisive: 4, tradeDecisiveDepth: 2, hiddenKeepBonus: 0,
      hiddenKeepMode: 'lost', raidFreeOk: true,                         // step 22 (user 2026-12-07), all bots
      ...STEP23_ON,                                                     // step 23 (user 2026-12-07), all bots
      // step 21 root rules (book) – OFF here, ON only in BOOK_PARAMS ("Bot đọc từ sách")
      cannonLeapByOutcome: false, raidHoleMalus: 0, raidHoleMax: 2, hiddenSwapGap: 0, hiddenSwapAttackers: 2,
    },
    chooseMove(state, J, ctx) {
      const w = E.resolveWeights(ctx.params);
      const p = { ...ctx.params };
      for (const k of ['opening', 'middlegame', 'endgame']) {           // allow 'phaseTime.middlegame=2', 'nodeScale.endgame=2'
        if (p[`phaseTime.${k}`] != null) p.phaseTime = { ...p.phaseTime, [k]: p[`phaseTime.${k}`] };
        if (p[`nodeScale.${k}`] != null) p.nodeScale = { ...p.nodeScale, [k]: p[`nodeScale.${k}`] };
      }
      const c = { ...ctx, params: p };
      const r = createSearcher(J, c, w).think(state, thinkTime(state, c, w));
      // the root score includes the style penalty of the chosen move: report the position's own score
      const info = { score: +(r.score + (r.move && r.move._pen ? r.move._pen : 0)).toFixed(2), depth: r.depth, nodes: r.nodes };
      if (r.root) info.root = r.root;   // debug=true: exact score of every root move (full window), for analysis
      return { move: r.move, info };
    },
    acceptDraw(state, J, ctx) {
      return E.evaluate(state, J, ctx.side, E.resolveWeights(ctx.params)) <= ctx.params.drawThreshold;
    },
  });

  // ── Styles sharing the same algorithm ──
  // reference variants keep their old behaviour: step-12 rules off, developFirst back on (unless they override it)
  // Step 21 – rules from the book "Bí quyết trở thành cao thủ cờ úp" (user 2026-12-04). User (2026-12-07): a bot of its
  // own, "Bot đọc từ sách" (level-4-book); `search` and the other bots keep them off.
  const BOOK_PARAMS = {
    // eval terms (eval.js / fastpos.js)
    'P.palace': -1,                                                  // own revealed Pawn inside our palace
    trappedEndFactor: 2, trappedRoleRC: 1.5, trappedValueRef: 3,     // hiddenTrapped by role / pool value / phase
    eLatticeKing: 0.5, eLatticePalace: 0.5, eLatticeWeak: 0.3,       // Elephant lattices
    backRankCannon: 0.2, backRankCannonHit: 0.1,                     // "pháo đáy"
    // root rules (styleMalus)
    cannonLeapByOutcome: true,                                       // "chiết quân" penalty by outcome
    raidHoleMalus: 0.5, raidHoleMax: 2,                              // hole left by a hidden-Cannon raid
    hiddenSwapGap: 4, hiddenSwapAttackers: 2,                        // hidden-for-hidden Cannon swap allowed
  };
  // step 23 off: anti-pháo-trống bonus through enemy pieces, no check/shuffle tie-breakers, raids allowed by the
  // older conditions, revealing the hidden Rook-square piece always penalised
  const STEP26_OFF = { checkRevealKeep: false, repeatOpeningOnly: false };
  const STEP23_OFF = { ...STEP26_OFF, antiEmptyEnemyStop: false, quietCheckMalus: 0, backForthMalus: 0, raidOnlyFree: false, secondRookFree: false };
  // step 22 off: hidden-keep bonus counting every hidden piece (reveals too), raid onto an undefended piece penalised
  const STEP22_OFF = { ...STEP23_OFF, hiddenKeepMode: 'board', raidFreeOk: false };
  // step 21 off (explicit, so a reference stays unchanged even if a base value changes later)
  const STEP21_OFF = {
    ...STEP22_OFF,
    'P.palace': 0, trappedEndFactor: 1, trappedRoleRC: 1, trappedValueRef: 0, eLatticeKing: 0, eLatticePalace: 0,
    eLatticeWeak: 0, backRankCannon: 0, backRankCannonHit: 0, cannonLeapByOutcome: false, raidHoleMalus: 0, hiddenSwapGap: 0,
  };
  const STEP19_OFF = {
    ...STEP21_OFF,
    hiddenRookBonus: 0, hiddenRookBonusEnd: 0, hiddenCannonBonus: 0, hiddenCannonBonusEnd: 0, blockedPawnValue: 0,
    advisorBlocked1: 0, advisorBlocked2: 0, advisorBlocked3: 0, revealRookMalus: 0, revealCannonMalus: 0,
    cannonRaidRookRule: false, tradeHiddenMalus: 0, hiddenKeepBonus: 0, earlyQuietMalus: 0,
  };
  const STEP17_OFF = { ...STEP19_OFF, advisorGuardBonus: 0, advisorDefendBonus: 0, advisorRevealMalus: 0, palaceGuardBonus: 1, minDepth: 0, antiEmptyCannonBonus: 2.5 };
  const STEP16_OFF = {
    ...STEP17_OFF,
    antiEmptyCannonBonus: 0, antiEyeBonus: 0, cannonFacingKingAway: 0, cannonFile2: 0, palaceCenterControlled: 0,
    releaseControlAllFiles: false, releaseMalus: 0, repeatMoveMalus: 0, repeatMoveMalus3: 0, aeAdventureMalus: 0, lmrPalaceExempt: false,
  };
  const STEP13_OFF = { ...STEP16_OFF, kingUpMalus: 0, kingSideMalus: 0 };
  const STEP12_OFF = { ...STEP13_OFF, strengthGap: 0, palaceGuardBonus: 0, developFirstMalus: 1, developFirstQuietMalus: 0.3 };
  Bots.variant('search', {
    id: 'search-v4', name: 'Bot tìm kiếm (bước 4)', hidden: true,
    description: '[Tham chiếu] Bản trước khi có ưu tiên lật quân – giữ lại để đo tiến bộ.',
    params: { ...STEP12_OFF, openingOrder: false, revealTopK: 0, revealTopKRoot: 0, qHiddenPly: 1, hiddenTrapped: 0, keepThreatened: false, horseReach: 0, cannonRaidMalus: 0, hiddenRookCaptureMalus: 0, developFirstMalus: 0, developFirstQuietMalus: 0, guardRookBonus: 0, horseBlockBonus: 0, horseCheckThreat: 0, cannonFacingKing: 0, cannonEmptyFile: 0, centralCannon: 0, releaseControlMalus: 0, cannonLeapMalus: 0 },
  });
  Bots.variant('search', {
    id: 'search-v5', name: 'Bot tìm kiếm (bước 5)', hidden: true,
    description: '[Tham chiếu] Bản bước 5 (trước khi có điểm khống chế quân úp) – giữ lại để đo tiến bộ.',
    params: { ...STEP12_OFF, qHiddenPly: 1, hiddenTrapped: 0, keepThreatened: false, horseReach: 0, cannonRaidMalus: 0, hiddenRookCaptureMalus: 0, developFirstMalus: 0, developFirstQuietMalus: 0, guardRookBonus: 0, horseBlockBonus: 0, horseCheckThreat: 0, cannonFacingKing: 0, cannonEmptyFile: 0, centralCannon: 0, releaseControlMalus: 0, cannonLeapMalus: 0 },
  });
  Bots.variant('search', {
    id: 'search-v6', name: 'Bot tìm kiếm (bước 6)', hidden: true,
    description: '[Tham chiếu] Bản bước 6 (trước khi sửa lỗi khai cuộc: cản mã, cứu quân úp bị đe doạ) – giữ lại để đo tiến bộ.',
    params: { ...STEP12_OFF, keepThreatened: false, horseReach: 0, cannonRaidMalus: 0, hiddenRookCaptureMalus: 0, developFirstMalus: 0, developFirstQuietMalus: 0, guardRookBonus: 0, horseBlockBonus: 0, horseCheckThreat: 0, cannonFacingKing: 0, cannonEmptyFile: 0, centralCannon: 0, releaseControlMalus: 0, cannonLeapMalus: 0 },
  });
  Bots.variant('search', {
    id: 'search-v7', name: 'Bot tìm kiếm (bước 7)', hidden: true,
    description: '[Tham chiếu] Bản bước 7 (trước khi có an toàn Tướng: Mã chiếu, Pháo đầu, Pháo trống, Pháo vào giữa) – giữ lại để đo tiến bộ.',
    params: { ...STEP12_OFF, horseCheckThreat: 0, cannonFacingKing: 0, cannonEmptyFile: 0, centralCannon: 0, releaseControlMalus: 0, cannonLeapMalus: 0 },
  });
  Bots.variant('search', {
    id: 'search-v8', name: 'Bot tìm kiếm (bước 8)', hidden: true,
    description: '[Tham chiếu] Bản bước 8 (trước khi có: giữ Tốt khống chế quân úp, hạn chế phi Pháo úp) – giữ lại để đo tiến bộ.',
    params: { ...STEP12_OFF, releaseControlMalus: 0, cannonLeapMalus: 0 },
  });
  Bots.variant('search', {
    id: 'search-v9', name: 'Bot tìm kiếm (bước 11)', hidden: true,
    description: '[Tham chiếu] Bản trước khi có luật cân bằng quân ngửa (lật hàng Tốt, yếu thì lật thêm, mạnh thì khống chế, lên Sĩ khi Xe nhắm Cung) – giữ lại để đo tiến bộ.',
    params: { ...STEP12_OFF },
  });
  Bots.variant('search', {
    id: 'search-v10', name: 'Bot tìm kiếm (bước 12)', hidden: true,
    description: '[Tham chiếu] Bản trước khi phạt Tướng rời ô gốc – giữ lại để đo tiến bộ.',
    params: { ...STEP13_OFF },
  });
  Bots.variant('search', {
    id: 'search-v11', name: 'Bot tìm kiếm (bước 15)', hidden: true,
    description: '[Tham chiếu] Bản trước bước 16 (chống pháo trống, tượng nhòm tâm, giải vây, nước thừa) – giữ lại để đo tiến bộ.',
    params: { ...STEP16_OFF },
  });
  Bots.variant('search', {
    id: 'search-v12', name: 'Bot tìm kiếm (bước 16)', hidden: true,
    description: '[Tham chiếu] Bản trước bước 17 (giữ Sĩ úp chỉ khi có Xe chồng / mặt Tướng) – giữ lại để đo tiến bộ.',
    params: { ...STEP17_OFF },
  });
  Bots.variant('search', {
    id: 'search-v13', name: 'Bot tìm kiếm (bước 17)', hidden: true,
    description: '[Tham chiếu] Bản trước bản sửa lỗi làm tròn ở gốc (nước bị phạt fail-low có thể vượt nước tốt nhất).',
    params: { ...STEP19_OFF, rootEps: 0, hangPrune: false, predictSafetyLate: 0 },
  });
  Bots.variant('search', {
    id: 'search-v14', name: 'Bot tìm kiếm (trước bỏ nước nộp quân)', hidden: true,
    description: '[Tham chiếu] Bản trước khi bỏ các nước tự nộp quân trong cây tìm kiếm (hangPrune) – giữ lại để đo tiến bộ.',
    params: { ...STEP19_OFF, hangPrune: false, predictSafetyLate: 0 },
  });
  Bots.variant('search', {
    id: 'search-v15', name: 'Bot tìm kiếm (trước dự đoán cuối ván)', hidden: true,
    description: '[Tham chiếu] Bản trước khi giảm hệ số an toàn dự đoán ở cuối ván (predictSafetyLate) – giữ lại để đo tiến bộ.',
    params: { ...STEP19_OFF, predictSafetyLate: 0 },
  });
  Bots.variant('search', {
    id: 'search-v19', name: 'Bot tìm kiếm (bước 19)', hidden: true,
    description: '[Tham chiếu] Bản trước bước 20 (phạt đi quân đã lật khi còn nhiều quân úp).',
    params: { ...STEP21_OFF, earlyQuietMalus: 0 },
  });
  Bots.variant('search', {
    id: 'search-v25', name: 'Bot tìm kiếm (bước 25)', hidden: true,
    description: '[Tham chiếu] Bản trước bước 26 (nước lật quân chiếu luôn được xét, phạt đi một quân liên tục chỉ ở khai cuộc).',
    params: { ...STEP26_OFF },
  });
  Bots.variant('search', {
    id: 'search-v22', name: 'Bot tìm kiếm (bước 22)', hidden: true,
    description: '[Tham chiếu] Bản trước bước 23 (sửa luật pháo trống, phạt nhẹ nước chiếu/đi đi lại lại, chỉ vật pháo khi ăn không, ra Xe thứ hai).',
    params: { ...STEP23_OFF },
  });
  Bots.variant('search', {
    id: 'search-v21', name: 'Bot tìm kiếm (bước 21)', hidden: true,
    description: '[Tham chiếu] Bản trước bước 22 (thưởng giữ quân úp chỉ tính quân bị ăn, vật pháo ăn không không bị phạt).',
    params: { ...STEP22_OFF },
  });
  Bots.variant('search', {
    id: 'search-book', name: 'Bot tìm kiếm (luật từ sách)', hidden: true,
    description: 'search + các luật từ sách "Bí quyết trở thành cao thủ cờ úp" (bước 21) – dùng cho arena.',
    params: { ...BOOK_PARAMS },
  });
  Bots.variant('search', {
    id: 'search-v19-full', name: 'Bot tìm kiếm (bước 19 đủ luật)', hidden: true,
    description: 'Bước 19 với cả luật vật pháo chỉ khi hơn Xe và thưởng giữ quân úp 0,3 (yếu hơn trong arena).',
    params: { ...STEP21_OFF, cannonRaidRookRule: true, hiddenKeepBonus: 0.3 },
  });
  Bots.variant('search', {
    id: 'search-v16', name: 'Bot tìm kiếm (bước 18)', hidden: true,
    description: 'Bản trước bước 19 (giữ quân úp, Xe/Pháo úp có giá trị riêng, quân úp bị đè/chắn, hạn chế đổi quân lấy quân úp).',
    params: { ...STEP19_OFF },
  });
  Bots.variant('search', {
    id: 'search-fast', name: 'Bot tìm kiếm (nhanh)',
    description: 'Như Bot tìm kiếm nhưng chỉ nghĩ tối đa 0,3 giây mỗi nước.',
    params: { maxTimeMs: 300, phaseTime: { opening: 1, middlegame: 1, endgame: 1 } },
  });
  Bots.variant('search', {
    id: 'search-midgame', name: 'Bot tính lâu trung cuộc',
    description: 'Đi nhanh ở khai cuộc, dành gấp 2,5 lần thời gian cho trung cuộc.',
    params: { phaseTime: { opening: 0.5, middlegame: 2.5, endgame: 1.2 } },
  });
  Bots.variant('search', {
    id: 'search-endgame', name: 'Bot ưu tiên tàn cuộc',
    description: 'Đánh giá cao Mã, Xe, Tốt qua sông ở tàn cuộc (thích đổi quân để vào tàn cuộc), nghĩ lâu hơn khi vào tàn cuộc.',
    params: { 'H.endgame': 5.5, 'R.endgame': 11, 'P.crossed': 2.5, phaseTime: { opening: 0.8, middlegame: 1, endgame: 2 } },
  });

  // Step 15 (user, 2026-11-17: an iPhone got hot after ~10 minutes): CPU budget per move, used by level-4
  // minDepth 3 (step 17): always finish depth 3 – the node prediction sometimes stopped at depth 2 (game 2026-11-19 #14)
  // nodeScale (2026-11-23): the node budget per phase, so that the CPU time per move is the same in every phase –
  // measured ≈ 470 nodes/ms in the opening / middlegame, ≈ 625 in the endgame (fewer pieces) → endgame × 1.4
  const ECO_PARAMS = { maxNodes: 1200000, predictStop: true, easyMargin: 3, minDepth: 3, nodeScale: { opening: 1, middlegame: 1, endgame: 1.4 } };
  Bots.lib.search = { createSearcher, outcomes, hashState, ECO_PARAMS, hangingMove, STEP19_OFF, STEP21_OFF, STEP22_OFF, STEP23_ON, STEP23_OFF, STEP26_OFF, BOOK_PARAMS };
});
