// Run: node test/search.test.js
const assert = require('assert');
const J = require('../engine');
const bots = require('../bots');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const board = (pieces, turn = 'r') => {
  const s = J.createGame({ seed: 1 });
  s.board = s.board.map(() => null);
  for (const [x, y, side, type] of pieces) s.board[J.idx(x, y)] = { side, type, hidden: false, role: type };
  s.pools = { r: {}, b: {} };
  s.turn = turn;
  return s;
};
const ctx = (side) => ({ side, random: () => 0.5, now: () => performance.now(), timeBudgetMs: 1000 });
const think = async (spec, s) => (await bots.resolve(spec).chooseMove(J.cloneState(s), J, ctx(s.turn)));
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const name = (m) => `${J.squareName(m.from)}→${J.squareName(m.to)}`;

test('finds mate in 1', async () => {
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 1, 'r', 'R'], [8, 2, 'r', 'R']]);
  const r = await think('search:depth=2', s);
  assert.strictEqual(name(r.move), 'i7→i9');
  assert.ok(r.info.score > 900, `score ${r.info.score}`);
});

test('does not take a Pawn defended by a Rook (sees the recapture)', async () => {
  // Red Rook a4 can take Black Pawn a6, but Black Rook a9 recaptures
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 5, 'r', 'R'], [0, 3, 'b', 'P'], [0, 0, 'b', 'R'], [8, 9, 'r', 'P']]);
  const greedy = await think('greedy', s);
  assert.strictEqual(name(greedy.move), 'a4→a6', 'the greedy bot takes it');
  const r = await think('search:depth=2', s);
  assert.notStrictEqual(name(r.move), 'a4→a6');
});

test('takes an undefended piece', async () => {
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 5, 'r', 'R'], [0, 2, 'b', 'H'], [8, 0, 'b', 'P']]);
  const r = await think('search:depth=2', s);
  assert.strictEqual(name(r.move), 'a4→a7');
});

test('level-4 (step 15 CPU budget) stays within its node budget and does not start an iteration it cannot finish', async () => {
  const s = J.createGame({ seed: 21 });
  const eco = bots.get('level-4').params;
  const c = { side: 'r', random: () => 0.5, now: () => performance.now(), timeBudgetMs: 4000 };
  // warm-up: a cold (not yet JIT-compiled) first search is slow, and predictStop is time-based
  await bots.resolve('level-4').chooseMove(J.cloneState(s), J, c);
  const r = await bots.resolve('level-4').chooseMove(J.cloneState(s), J, c);
  assert.ok(r.info.nodes <= eco.maxNodes + 128, `nodes ${r.info.nodes}`);
  // opening: depth 3 costs ~0.12M nodes (~0.23M since step 19), depth 4 ~2M > budget → stops after depth 3 instead of
  // cutting depth 4
  assert.strictEqual(r.info.depth, 3);
  assert.ok(r.info.nodes < 300000, `nodes ${r.info.nodes}`);
});

test('level-4 plays an obvious move at once (easyMargin)', async () => {
  // Red Rook can take a free Black Rook; nothing else comes close
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 5, 'r', 'R'], [0, 1, 'b', 'R'], [8, 0, 'b', 'P'], [8, 9, 'r', 'P']]);
  const c = { side: 'r', random: () => 0.5, now: () => performance.now(), timeBudgetMs: 4000 };
  const full = await bots.resolve('search').chooseMove(J.cloneState(s), J, c);
  const eco = await bots.resolve('level-4').chooseMove(J.cloneState(s), J, c);
  assert.strictEqual(name(eco.move), 'a4→a8');
  assert.strictEqual(name(full.move), 'a4→a8');
  assert.strictEqual(eco.info.depth, bots.get('level-4').params.easyMinDepth);
  assert.ok(eco.info.nodes * 5 < full.info.nodes, `eco ${eco.info.nodes} vs full ${full.info.nodes}`);
});

test('fixed-depth search is reproducible', async () => {
  const s = J.createGame({ seed: 11 });
  const a = await think('search:depth=1', s);
  const b = await think('search:depth=1', s);
  assert.deepStrictEqual(a.move, b.move);
  assert.strictEqual(a.info.depth, 1);
});

test('respects the time limit', async () => {
  const s = J.createGame({ seed: 12 });
  const t = performance.now();
  const r = await think('search:maxTimeMs=200', s);
  const ms = performance.now() - t;
  assert.ok(ms < 600, `took ${ms.toFixed(0)}ms`);
  assert.ok(J.getLegalMoves(s).some((m) => m.from === r.move.from && m.to === r.move.to));
});

test('Star2 (probing at chance nodes) gives exactly the same score as without probing', async () => {
  for (let g = 0; g < 4; g++) {
    let s = J.createGame({ seed: 40 + g });
    for (let i = 0; i < g * 10 && !s.result; i++) { const ms = J.getLegalMoves(s); s = J.makeMove(s, ms[(i * 7 + g) % ms.length]); }
    const base = 'search:depth=2,tt=false,lmr=false,nullMove=false';
    const a = await think(base + ',probe=true', s);
    const b = await think(base + ',probe=false', s);
    assert.strictEqual(a.info.score, b.info.score, `seed ${40 + g}`);
    assert.ok(a.info.nodes <= b.info.nodes, 'probing must reduce the node count');
  }
});

test('regression: does not miss capturing a Rook when the revealed piece hits the probe bound exactly', async () => {
  // Red's (hidden) Cannon takes the hidden piece on black's Horse square and is revealed as a Rook on b9; Black must recapture with the piece on a9
  let s = J.createGame({ seed: 15 });
  s = J.makeMove(s, { from: J.idx(1, 7), to: J.idx(1, 0) }, { revealAs: 'R', captureAs: 'H' });
  for (const spec of ['search:depth=1', 'search:depth=2']) {
    const r = await think(spec, s);
    assert.strictEqual(name(r.move), 'a9→b9', spec);
  }
});

test('repetition: the bot avoids perpetual check when it is the violator', async () => {
  // Black threatens mate (Rook a1 locks rank 1, Rook h5 waits to drop to rank 0). Red holds on with Rook checks, King d9 ↔ d8.
  let s = board([[3, 0, 'b', 'K'], [4, 9, 'r', 'K'], [8, 2, 'r', 'R'], [0, 8, 'b', 'R'], [7, 5, 'b', 'R'], [0, 6, 'r', 'P']]);
  s.k1 = null; s.key = J.positionKey(s); s.rep = { key: s.key, from: -1, to: -1, prev: null, len: 1 };
  const cycle = [[8, 2, 8, 0], [3, 0, 3, 1], [8, 0, 8, 1], [3, 1, 3, 0]];
  for (const [a, b, c, d] of cycle) s = J.makeMove(s, { from: J.idx(a, b), to: J.idx(c, d) });
  // After 1 cycle: checking again with i8→i9 is still legal (2nd repetition). A bot unaware of the rules keeps checking;
  // a bot aware of them knows it will be forced to deviate next cycle, so it deviates now.
  assert.strictEqual(name((await think('search:depth=2,repetition=false', s)).move), 'i8→i9');
  for (const spec of ['search:depth=2', 'search:depth=3']) {
    assert.notStrictEqual(name((await think(spec, s)).move), 'i8→i9', spec);
  }
  // After 2 cycles: the check repeating a 3rd time is outright forbidden
  for (const [a, b, c, d] of [[8, 1, 8, 0], [3, 0, 3, 1], [8, 0, 8, 1], [3, 1, 3, 0]]) s = J.makeMove(s, { from: J.idx(a, b), to: J.idx(c, d) });
  assert.deepStrictEqual(J.forbiddenMoves(s).map((m) => `${J.squareName(m.from)}→${J.squareName(m.to)}:${m.violation}`), ['i8→i9:perpetual-check']);
  const r = await think('search:depth=2,repetition=false', s);
  assert.notStrictEqual(name(r.move), 'i8→i9', 'even a bot unaware of the rules cannot pick a forbidden move');
});

test('bot styles are registered', () => {
  for (const id of ['search', 'search-fast', 'search-midgame', 'search-endgame', 'search-v4', 'search-v5', 'search-v6', 'search-v7']) assert.ok(bots.get(id), id);
  const sp = bots.resolve('search').params;
  assert.deepStrictEqual([sp.horseCheckThreat, sp.cannonFacingKing, sp.cannonEmptyFile, sp.centralCannon, sp.bottomCannon],
    [0.4, 0.5, 0.8, 0.3, undefined], 'step 8 on in search, pháo giác off');
  assert.strictEqual(bots.resolve('level-4').params.cannonEmptyFile, 0.8, 'levels inherit it');
  assert.strictEqual(bots.resolve('search').params.hiddenTrapped, 0.3);
  assert.strictEqual(bots.resolve('search-v5').params.hiddenTrapped, 0, 'reference keeps the old evaluation');
  assert.strictEqual(bots.resolve('search-endgame').params['R.endgame'], 11);
});

test('difficulty levels are registered in order', () => {
  assert.deepStrictEqual(bots.levels().map((l) => l.id), ['level-1', 'level-2', 'level-3', 'level-4']);
  assert.ok(bots.levels().every((l) => l.levelName && l.baseId === 'search'));
  // level-4 ("Bot Cải tiến 1") was removed from the bot list by the user (2026-12-08): hidden, the others visible
  assert.deepStrictEqual(bots.levels().filter((l) => l.hidden).map((l) => l.id), ['level-4']);
  assert.strictEqual(bots.get('search').level, undefined, 'the base bot is not a level');
});

test('randomness: varies the move, but only among near-best moves', async () => {
  const s0 = J.createGame({ seed: 5 });
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const c = { ...ctx('r'), random: bots.seededRandom(i) };
    const r = await bots.resolve('search:depth=1,randomness=1.5').chooseMove(J.cloneState(s0), J, c);
    seen.add(name(r.move));
  }
  assert.ok(seen.size > 1, 'should not always play the same move');
  // a free Rook (+9) is far above every alternative: even the easiest level always takes it
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 5, 'r', 'R'], [0, 2, 'b', 'R'], [8, 0, 'b', 'P'], [8, 9, 'r', 'P']]);
  for (let i = 0; i < 8; i++) {
    const r = await bots.resolve('level-1').chooseMove(J.cloneState(s), J, { ...ctx('r'), random: bots.seededRandom(i) });
    assert.strictEqual(name(r.move), 'a4→a7', `seed ${i}`);
  }
  // a mate is never thrown away
  const m = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 1, 'r', 'R'], [8, 2, 'r', 'R']]);
  for (let i = 0; i < 8; i++) {
    const r = await bots.resolve('level-2').chooseMove(J.cloneState(m), J, { ...ctx('r'), random: bots.seededRandom(i) });
    assert.strictEqual(name(r.move), 'i7→i9', `seed ${i}`);
  }
});

/** Start position (seed 3) with some squares changed: [x, y, side, type] (type null = empty square). */
const fromStart = (changes) => {
  const s = J.createGame({ seed: 3 });
  for (const [x, y, side, type] of changes) {
    if (type) { s.board[J.idx(x, y)] = { side, type, hidden: false, role: 'P' }; s.pools[side][type]--; } else s.board[J.idx(x, y)] = null;
  }
  return s;
};

// The step-7 tests below use search-v7 (= search without the step-8 evaluation terms) so that they keep testing
// exactly the rule they are about.
test('a hidden piece in danger is not dropped by reveal pruning (keepThreatened)', async () => {
  // Black Cannon a5 attacks the red hidden piece a0 through the Pawn a3; nothing defends a0. Its way out is a
  // low-priority reveal (e.g. b0→c2 frees b0), which root pruning used to drop – the bot then lost a0 for nothing.
  const s = fromStart([[0, 4, 'b', 'C'], [1, 2, 'b', null]]);
  const off = await think('search-v7:depth=2,keepThreatened=false,horseReach=0', s);
  const on = await think('search-v7:depth=2,horseReach=0', s);
  assert.ok(on.info.score > off.info.score, `${on.info.score} should beat ${off.info.score}`);
  assert.notStrictEqual(name(on.move), name(off.move));
});

test('blocks an enemy Horse that came out on the edge with a Pawn (horseBlockBonus)', async () => {
  // Black Horse a5 (revealed from the edge Pawn) can jump into red's camp via b3; pushing the Pawn a3→a4 blocks its leg
  const s = fromStart([[0, 4, 'b', 'H'], [0, 3, 'b', null], [4, 5, 'r', 'P'], [4, 6, 'r', null]]);
  assert.notStrictEqual(name((await think('search-v7:depth=2,horseBlockBonus=0,cannonRaidMalus=0', s)).move), 'a3→a4');
  assert.strictEqual(name((await think('search-v7:depth=2', s)).move), 'a3→a4');
  // the eval-based alternative (horseReach, off by default) also finds it
  assert.strictEqual(name((await think('search-v7:depth=2,horseBlockBonus=0,horseReach=0.3', s)).move), 'a3→a4');
});

test("no 'cản mã' bonus for a block that still leaves our Pawn to the Horse (game 2026-11-12)", async () => {
  // i3i4 (Advisor) c6c5 (Pawn) a3a4 (Horse): the red Horse a4 can take c5 and jump to b6. a6a5 blocks only b6 –
  // it used to get the bonus and was played although it was worse; now the bonus needs a full block
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  let s = J.createGame({ seed: 1 });
  for (const [f, t, r] of [['i3', 'i4', 'A'], ['c6', 'c5', 'P'], ['a3', 'a4', 'H']]) s = J.makeMove(s, { from: sq(f), to: sq(t) }, { revealAs: r });
  const r = await think('search-v7:depth=2,debug=true', s);
  assert.strictEqual(r.info.root.find((x) => name(x) === 'a6→a5').pen, 0);
});

test('a chased hidden Cannon prefers stepping to a safe square over raiding (game 2026-11-12)', async () => {
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  let s = J.createGame({ seed: 1 });
  for (const [f, t, r, c] of [['i3', 'i4', 'A'], ['c6', 'c5', 'P'], ['a3', 'a4', 'H'], ['a6', 'a5', 'A'], ['a4', 'c5', null, null]]) {
    s = J.makeMove(s, { from: sq(f), to: sq(t) }, r ? { revealAs: r } : {});
  }
  // the red Horse c5 attacks the hidden Cannon b7; b7xb0 (raid) used to be free of penalty because b7 was attacked
  const r = await think('search-v7:depth=2,debug=true', s);
  assert.strictEqual(r.info.root.find((x) => name(x) === 'b7→b0').pen, 0.75);
  assert.strictEqual(name(r.move), 'b7→e7');
});

test('step 9: an edge Pawn holding the enemy hidden edge Pawn is not pushed into its mouth', async () => {
  // Black Pawn a5 controls the red hidden Pawn a3 (its only square a4 is attacked): its job is done, reveal instead
  const s = J.makeMove(J.createGame({ seed: 1 }), { from: J.idx(4, 6), to: J.idx(4, 5) }, { revealAs: 'P' });
  s.board[J.idx(0, 3)] = null; s.board[J.idx(0, 4)] = { side: 'b', type: 'P', hidden: false, role: 'P' }; s.pools.b.P--;
  const r = await think('search-v9:depth=1,debug=true', s);
  const pen = (a, b) => r.info.root.find((x) => name(x) === `${a}→${b}`).pen;
  assert.strictEqual(pen('a5', 'a4'), 1);
  assert.notStrictEqual(name(r.move), 'a5→a4');
  // a centre Pawn, or an edge Pawn with no hidden Pawn opposite, is free to advance
  const t = J.cloneState(s);
  t.board[J.idx(0, 6)] = null;
  const r2 = await think('search-v9:depth=1,debug=true', t);
  assert.strictEqual(r2.info.root.find((x) => name(x) === 'a5→a4').pen, 0);
});

test("step 9: 'phi pháo úp' – a hidden Cannon leaping into the opponent's half pays for the chance of a weak piece", async () => {
  const s = J.makeMove(J.createGame({ seed: 1 }), { from: J.idx(4, 6), to: J.idx(4, 5) }, { revealAs: 'P' });
  const r = await think('search-v9:depth=1,debug=true,revealTopKRoot=0', s);
  const pen = (a, b) => r.info.root.find((x) => name(x) === `${a}→${b}`).pen;
  close(pen('b7', 'b3'), 9 / 15);                       // A2 + E2 + P5 of the 15 hidden black pieces
  assert.strictEqual(pen('b7', 'b5'), 0, 'staying in our half is free');
  // opening only: with 6 pieces off the board (26 left = middlegame) there is no penalty
  const t = J.cloneState(s);
  for (const [x, y] of [[0, 6], [8, 6], [2, 6], [0, 3], [8, 3], [2, 3]]) t.board[J.idx(x, y)] = null;
  const r2 = await think('search-v9:depth=1,debug=true,revealTopKRoot=0', t);
  assert.strictEqual(r2.info.root.find((x) => name(x) === 'b7→b3').pen, 0);
});

test('keepThreatened only while at least 3 Rooks/Cannons/Horses are still hidden', async () => {
  const s = fromStart([[0, 4, 'b', 'C'], [1, 2, 'b', null]]);
  const n = async (spec) => (await think(spec, s)).info.nodes;
  const on = await n('search-v7:depth=1'), off = await n('search-v7:depth=1,keepThreatened=false');
  assert.ok(on > off, 'full pool: reveal pruning is lifted');
  s.pools.r = { ...s.pools.r, R: 0, C: 0, H: 2 };          // only 2 strong pieces left hidden
  assert.strictEqual(await n('search-v7:depth=1'), await n('search-v7:depth=1,keepThreatened=false'));
});

test('cannon raid only with a Rook out and a richer enemy pool', async () => {
  const s = J.makeMove(J.createGame({ seed: 2 }), { from: J.idx(4, 6), to: J.idx(4, 5) });   // Red e3e4; Black to move
  const raidPen = async (st) => (await think('search-v7:depth=1,debug=true', st)).info.root
    .find((x) => name(x) === 'b7→b0').pen;
  assert.strictEqual(await raidPen(s), 1.5, 'no Rook out');
  const t = J.cloneState(s);
  t.board[J.idx(4, 1)] = null; t.board[J.idx(5, 1)] = { side: 'b', type: 'R', hidden: false, role: 'P' }; t.pools.b.R--;
  assert.strictEqual(await raidPen(t), 0, 'Rook out, Red still has more strong pieces hidden');
  t.pools.r = { ...t.pools.r, R: 0 };
  assert.strictEqual(await raidPen(t), 1.5, 'Rook out but our hidden pieces are worth more');
});

test('expert habits: no early hidden-Cannon raid, hidden Rook does not capture weak pieces', async () => {
  const kind = (s, m) => {
    const a = s.board[m.from], t = s.board[m.to];
    if (!t || !a.hidden) return '';
    if (a.role === 'C' && t.hidden) return 'cannon-raid';
    if (a.role === 'R' && (t.hidden || !['R', 'C', 'H'].includes(t.type))) return 'rook-capture';
    return '';
  };
  let rawRaids = 0;
  for (const seed of [2, 3, 4, 5]) {
    // Red opens e3e4; Black replies. The step-6 bot raids b7xb0 here; the new one should not.
    const s = J.makeMove(J.createGame({ seed }), { from: J.idx(4, 6), to: J.idx(4, 5) });
    if (kind(s, (await think('search-v6:depth=2', s)).move) === 'cannon-raid') rawRaids++;
    assert.strictEqual(kind(s, (await think('search-v7:depth=2', s)).move), '', `seed ${seed}`);
  }
  assert.ok(rawRaids >= 3, 'test positions should tempt the old bot');
  // after Black's raid, the old bot recaptures with its hidden Rook a0; the new one keeps it hidden
  // unless the raider turned out to be a Rook / Cannon / Horse
  for (const seed of [2, 3, 5]) {
    let s = J.makeMove(J.createGame({ seed }), { from: J.idx(4, 6), to: J.idx(4, 5) });
    s = J.makeMove(s, { from: J.idx(1, 2), to: J.idx(1, 9) });
    const raider = s.board[J.idx(1, 9)].type;
    const m = (await think('search-v7:depth=2', s)).move;
    if (!['R', 'C', 'H'].includes(raider)) assert.strictEqual(kind(s, m), '', `seed ${seed}, raider ${raider}`);
  }
});

test('guards a hidden Rook attacked by an enemy Cannon by putting a piece in the line (guardRookBonus)', async () => {
  // Black Cannon a5 attacks the hidden Rook a0 through a3: the expert move is c0→a2 (or b0→a2) to block it
  const s = fromStart([[0, 4, 'b', 'C'], [1, 2, 'b', null]]);
  assert.notStrictEqual(name((await think('search-v7:depth=2,guardRookBonus=0', s)).move), 'c0→a2');
  assert.ok(['c0→a2', 'b0→a2'].includes(name((await think('search-v7:depth=2', s)).move)));
});

test('reveals first when the opponent already has a Rook out and we have no big piece out (developFirst)', async () => {
  // Black has a Rook on c8; Red only has an Advisor out, which could take the hidden Pawn a6
  const s = fromStart([[2, 1, 'b', 'R'], [2, 0, 'b', null], [1, 4, 'r', 'A'], [3, 9, 'r', null]]);
  const r = await think('search-v7:depth=2,debug=true', s);
  const pen = (from, to) => r.info.root.find((x) => name(x) === `${from}→${to}`).pen;
  assert.strictEqual(pen('b5', 'a6'), 1, 'Advisor taking a hidden piece');
  assert.strictEqual(pen('b5', 'c4'), 0.3, 'other Advisor moves');
  assert.strictEqual(pen('e3', 'e4'), 0, 'reveal moves are free');
});

// ── Step 12: revealed-strength balance (user's experience, 2026-11-13) ──
test('step 12: Pawn row first when equal, back-rank reveals cost when ahead (strength modes)', async () => {
  const s = J.makeMove(J.createGame({ seed: 1 }), { from: J.idx(4, 6), to: J.idx(4, 5) }, { revealAs: 'P' });  // Red e3e4
  const pens = async (st) => {
    const r = await think('search:depth=1,debug=true,controlBonus=0,revealTopKRoot=0', st);
    return (a, b) => r.info.root.find((x) => name(x) === `${a}→${b}`).pen;
  };
  let pen = await pens(s);                                   // 0 vs 0: equal
  assert.strictEqual(pen('a6', 'a5'), -0.4, 'safe Pawn-row reveal');
  assert.strictEqual(pen('e6', 'e5'), 0, 'e5 is in the mouth of the Pawn e4 and undefended: no bonus');
  assert.strictEqual(pen('b9', 'c7'), 0);
  const t = J.cloneState(s);                                 // Black gets a revealed Rook on e8: ahead by 9
  t.board[J.idx(4, 1)] = { side: 'b', type: 'R', hidden: false, role: 'P' }; t.pools.b.R--;
  pen = await pens(t);
  assert.strictEqual(pen('a6', 'a5'), 0, 'ahead: Pawn row neither rewarded nor penalised');
  assert.strictEqual(pen('b9', 'c7'), 0.3, 'ahead: back-rank reveal');
  assert.strictEqual((await think('search-v9:depth=1,debug=true,revealTopKRoot=0', t)).info.root.find((x) => name(x) === 'b9→c7').pen, 0);
});

test('step 12: behind in revealed strength → reveal instead of the lone Rook raid (game 2026-11-13, move 11)', async () => {
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  let s = J.createGame({ seed: 1 });
  for (const [f, t, r, c] of [['i3', 'i4', 'A'], ['i6', 'i5', 'P'], ['g3', 'g4', 'P'], ['i5', 'i4'], ['c3', 'c4', 'P'],
    ['a6', 'a5', 'R'], ['a3', 'a4', 'P'], ['a5', 'e5'], ['c0', 'e2', 'H'], ['e5', 'e3', null, 'E'], ['b0', 'c2', 'R']]) {
    s = J.makeMove(s, { from: sq(f), to: sq(t) }, { ...(r ? { revealAs: r } : {}), ...(c ? { captureAs: c } : {}) });
  }
  // Black: Rook (9) vs Red Rook + Horse (13) → behind
  const r = await think('search-v16:depth=2,debug=true', s);
  const pen = (a, b) => r.info.root.find((x) => name(x) === `${a}→${b}`).pen;
  assert.strictEqual(pen('e3', 'h3'), 1);
  assert.ok(s.board[r.move.from].hidden, `plays a reveal, not ${name(r.move)}`);
});

test('step 12: reveal the hidden Advisor a revealed Rook hits next to the King (palaceGuardBonus – off since step 17)', async () => {
  // Black Rook d7 looks down the open d-file at the red hidden piece d0 next to the King e0 (rule kept in search-v12)
  const s = fromStart([[3, 2, 'b', 'R']]);
  const r = await think('search-v12:depth=1,debug=true,revealTopKRoot=0', s);
  const pen = (a, b) => r.info.root.find((x) => name(x) === `${a}→${b}`).pen;
  assert.strictEqual(pen('d0', 'e1'), -1, 'reveal the piece itself');
  assert.strictEqual(pen('b2', 'd2'), -1, 'or block the file with a reveal');
  assert.strictEqual(pen('f0', 'e1'), 0);
});

test('step 13: the King prefers to stay home – recapture with the hidden Advisor, not the King (game 2026-11-13)', async () => {
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  let s = J.createGame({ seed: 1 });
  for (const [f, t, r] of [['i3', 'i4', 'P'], ['e6', 'e5', 'E'], ['g3', 'g4', 'C'], ['g9', 'i7', 'E'], ['c3', 'c4', 'P'],
    ['a6', 'a5', 'C'], ['b0', 'a2', 'P'], ['e5', 'g3'], ['e3', 'e4', 'P'], ['a5', 'a8'], ['f0', 'e1', 'P'], ['g6', 'g5', 'P'],
    ['g4', 'f4'], ['a8', 'e8'], ['f4', 'f2'], ['b9', 'c7', 'P'], ['f2', 'e2'], ['g5', 'g4'], ['h0', 'g2', 'H'], ['b7', 'b5', 'A'],
    ['e2', 'e8']]) {
    s = J.makeMove(s, { from: sq(f), to: sq(t) }, r ? { revealAs: r } : {});
  }
  const r = await think('search:depth=2,debug=true', s);
  const pen = (a, b) => r.info.root.find((x) => name(x) === `${a}→${b}`).pen;
  assert.strictEqual(pen('e9', 'e8'), 1, 'King forward off its start square');
  assert.notStrictEqual(name(r.move), 'e9→e8');
  assert.strictEqual(name((await think('search-v10:depth=2', s)).move), 'e9→e8', 'the step-12 bot took with the King');
  // sideways costs less (strengthGap=0: Black is also "behind" here, rule 2 would add its quiet-move penalty)
  const t = J.cloneState(s);
  t.board[sq('d9')] = null;
  const r2 = await think('search:depth=1,debug=true,strengthGap=0', t);
  assert.strictEqual(r2.info.root.find((x) => name(x) === 'e9→d9').pen, 0.3);
});

// ── Step 16 (user's game report 2026-11-18) ──────────────────────────────────────────────────────────
// Game 2 of the report (Red = user, Black = bot), replayed with the logged reveals
const GAME_2018 = 'Đỏ: [úp Tốt]→Tượng i3→i4 Đen: [úp Tốt]→Tượng g6→g5 Đỏ: [úp Tốt]→Tốt e3→e4 Đen: [úp Tốt]→Mã a6→a5 Đỏ: [úp Tốt]→Tốt a3→a4 Đen: [úp Tốt]→Pháo c6→c5 Đỏ: [úp Tượng]→Pháo c0→e2 Đen: Tượng g5→e3 Đỏ: Tốt a4→a5 ăn Mã Đen: Pháo c5→i5 Đỏ: Tượng i4→g6 Đen: Pháo i5→g5 Đỏ: [úp Mã]→Xe h0→i2 Đen: [úp Tốt]→Tốt i6→i5 Đỏ: [úp Pháo]→Mã h2→h9 ăn Xe (úp) Đen: [úp Xe]→Tốt i9→h9 ăn Mã Đỏ: Xe i2→f2 Đen: Tốt i5→i4 Đỏ: [úp Tốt]→Sĩ g3→g4 Đen: [úp Tượng]→Mã c9→e7 Đỏ: Sĩ g4→h5 Đen: [úp Mã]→Sĩ b9→c7 Đỏ: [úp Tốt]→Tượng c3→c4 Đen: Tốt i4→h4 Đỏ: Tốt e4→e5 Đen: [úp Tốt]→Tốt e6→e5 ăn Tốt Đỏ: Pháo e2→e5 ăn Tốt Đen: Mã e7→c6 Đỏ: Pháo e5→e4 Đen: [úp Pháo]→Tượng b7→b4';
function replayLog(text, upto) {
  const T = { 'Tướng': 'K', 'Sĩ': 'A', 'Tượng': 'E', 'Mã': 'H', 'Xe': 'R', 'Pháo': 'C', 'Tốt': 'P' };
  const sq = (x) => J.idx('abcdefghi'.indexOf(x[0]), 9 - +x[1]);
  const re = /(Đỏ|Đen): (?:\[úp (\S+)\]→)?(\S+) ([a-i]\d)→([a-i]\d)(?: ăn (Tướng|Sĩ|Tượng|Mã|Xe|Pháo|Tốt)( \(úp\))?)?/g;
  let s = J.createGame({ seed: 1 }), m, n = 0;
  const history = [];
  while ((m = re.exec(text)) && n < upto) {
    const from = sq(m[4]), to = sq(m[5]), opts = { trusted: true };
    if (s.board[from].hidden) opts.revealAs = T[m[3]];
    if (s.board[to] && s.board[to].hidden) opts.captureAs = T[m[6]];
    s = J.makeMove(s, { from, to }, opts);
    history.push({ from, to });
    n++;
  }
  return { s, history };
}
const rootOf = async (spec, s, history) => {
  const r = await bots.resolve(`${spec},debug=true`).chooseMove(J.cloneState(s), J, { ...ctx(s.turn), history });
  return { r, root: r.info.root, find: (n) => r.info.root.find((x) => name(x) === n) };
};

test('step 16 rule 1: with an enemy Cannon on the King file and the file thin, the bot puts an Advisor on e8 first', async () => {
  // move 26 of the reported game: the bot (Black) played e6xe5, opening the file → Pháo e2xe5+, then pháo trống
  const { s, history } = replayLog(GAME_2018, 25);
  const old = await think('search-v11:depth=4', s);
  assert.strictEqual(name(old.move), 'e6→e5', 'the old bot opens the file');
  const r = await bots.resolve('search-v16:depth=4').chooseMove(J.cloneState(s), J, { ...ctx(s.turn), history });
  assert.ok(['f9→e8', 'd9→e8'].includes(name(r.move)), `played ${name(r.move)}`);
});

test('step 16 rule 2 + LMR fix: against an eyeing Elephant (g6 → e8 through f7) the eye is blocked', async () => {
  // move 30: the bot played b7b4 (it missed Xe f2→f8 because LMR reduced that quiet move); h7→f7 blocks the eye
  const { s, history } = replayLog(GAME_2018, 29);
  const { find } = await rootOf('search-v16:depth=2', s, history);
  const f7 = find('h7→f7');
  assert.ok(f7 && f7.pen <= -0.6, `h7→f7 is kept at the root with the bonus (${f7 && f7.pen})`);
  const { find: findOld } = await rootOf('search-v11:depth=2', s, history);
  assert.ok(!findOld('h7→f7'), 'the old bot pruned it at the root');
  // with the LMR exemption the full-window score of b7b4 at depth 4 sees the mate threat
  const r = await bots.resolve('search-v16:depth=4').chooseMove(J.cloneState(s), J, { ...ctx(s.turn), history });
  assert.notStrictEqual(name(r.move), 'b7→b4');
});

test('step 16: pushing a revealed Pawn into the mouth of a hidden Pawn is penalised on every file', async () => {
  // Black revealed Pawn e5 (x4,y4), Red hidden Pawn still on e3 (x4,y6): e5→e4 frees it (game 1 of the report)
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [4, 4, 'b', 'P'], [0, 0, 'b', 'R'], [8, 9, 'r', 'R']], 'b');
  s.board[J.idx(4, 6)] = { side: 'r', type: null, hidden: true, role: 'P' };
  s.pools = { r: { P: 1 }, b: {} };
  const spec = 'search:depth=1,strengthGap=0,palaceGuardBonus=0,phase.middlegameAbove=0';
  const { find } = await rootOf(spec, s, []);
  assert.ok(find('e5→e4').pen >= 1, `pen ${find('e5→e4').pen}`);
  const { find: f2 } = await rootOf(`${spec},releaseControlAllFiles=false`, s, []);
  assert.ok(!(f2('e5→e4').pen >= 1), 'step 9 alone: edge files only');
});

test('step 16: the same revealed piece moving again (0.3, third time 0.6); A/E wandering into the enemy half (0.5)', async () => {
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [0, 2, 'b', 'R'], [8, 9, 'r', 'R'], [2, 0, 'b', 'E'], [7, 9, 'r', 'P']], 'b');
  const spec = 'search-v25:depth=1,strengthGap=0,palaceGuardBonus=0,phase.middlegameAbove=0';
  // Black's previous move ended on a7 (0,2); the one before ended on a9, from where a9→… : third move in a row
  const h2 = [{ from: J.idx(0, 0), to: J.idx(0, 2) }, { from: J.idx(8, 9), to: J.idx(8, 8) }];
  const h3 = [{ from: J.idx(1, 0), to: J.idx(0, 0) }, { from: J.idx(8, 8), to: J.idx(8, 9) }, ...h2];
  assert.strictEqual((await rootOf(spec, s, h2)).find('a7→b7').pen, 0.3);
  assert.strictEqual((await rootOf(spec, s, h3)).find('a7→b7').pen, 0.6);
  assert.strictEqual((await rootOf(spec, s, [])).find('a7→b7').pen, 0);
  // step 26: in the middlegame the current bot no longer penalises it (this test runs the step-16 rule on search-v25)
  assert.strictEqual((await rootOf(spec.replace('search-v25', 'search'), s, h3)).find('a7→b7').pen, 0);
  // Elephant c9 → e7 stays home; a revealed Elephant crossing the river is penalised
  const t = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [2, 4, 'b', 'E'], [8, 9, 'r', 'R'], [7, 9, 'r', 'P']], 'b');
  const { find } = await rootOf(spec, t, []);
  assert.strictEqual(find('c5→e3').pen, 0.5);
  assert.strictEqual(find('c5→a7').pen, 0);
});

test('step 16 eval: pháo đầu away from home, pháo đầu xa (2 between), palace centre controlled', () => {
  const E = bots.lib.eval;
  // w0 = the same weights with the two step-16 terms off (later steps' terms, e.g. step 21 P.palace, cancel out)
  const w = E.resolveWeights(bots.get('search').params);
  const w0 = E.resolveWeights({ ...bots.get('search').params, cannonFile2: 0, palaceCenterControlled: 0 });
  // Red Cannon e2 (4,7) on Black King's file e9 (4,0) with 2 pieces between (Black Pawns e6, e7)
  const s = board([[4, 0, 'b', 'K'], [3, 9, 'r', 'K'], [4, 7, 'r', 'C'], [4, 3, 'b', 'P'], [4, 2, 'b', 'P']], 'r');
  assert.strictEqual(E.cannonScreens(s, J, 'b', J.idx(4, 0)), 2);
  const d = E.evaluate(s, J, 'r', w) - E.evaluate(s, J, 'r', w0);
  assert.ok(Math.abs(d - 0.25) < 1e-9, `cannonFile2 ${d}`);
  // the square in front of the Black King (e8) attacked by a Red Elephant on g6 (6,3): +0.5
  s.board[J.idx(6, 3)] = { side: 'r', type: 'E', hidden: false, role: 'E' };
  const d2 = E.evaluate(s, J, 'r', w) - E.evaluate(s, J, 'r', w0);
  assert.ok(Math.abs(d2 - 0.75) < 1e-9, `+ palace centre controlled ${d2}`);
});

// ── Step 17: keeping the hidden piece on an Advisor square (user, 2026-11-20) ──
/** Starting position (all hidden) for Black to move, with the given changes [x, y, piece | null]. */
function startWith(changes, turn = 'b') {
  const s = J.createGame({ seed: 5 });
  for (const [x, y, pc] of changes) s.board[J.idx(x, y)] = pc;
  s.turn = turn;
  s.pools.r = { A: 2, E: 2, H: 2, R: 0, C: 2, P: 5 };
  return s;
}
const RED_R = { side: 'r', type: 'R', hidden: false, role: 'R' };

test('step 17: doubled Rooks on the f-file → reveal the wing Horse / Elephant (hidden corner Rook guards f9), not f9 itself', async () => {
  // Red Rook f5 (5,4) hits the hidden f9; a second Red Rook a4 (0,5) reaches f4 along its rank → can double
  const s = startWith([[0, 9, null], [8, 9, null], [5, 4, RED_R], [0, 5, RED_R]]);
  const spec = 'search:depth=1,strengthGap=0,revealTopKRoot=0';
  const { find } = await rootOf(spec, s, []);
  assert.ok(find('h9→g7').pen <= -0.4 + 1e-9, `h9→g7 ${find('h9→g7').pen}`);
  assert.ok(find('g9→e7').pen <= -0.4 + 1e-9, `g9→e7 ${find('g9→e7').pen}`);
  assert.ok(find('f9→e8').pen >= 0.5 - 1e-9, `f9→e8 ${find('f9→e8').pen}`);
  // one Rook alone (the other cannot reach the file): no danger, nothing special
  const t = startWith([[0, 9, null], [8, 9, null], [5, 4, RED_R], [0, 5, RED_R], [2, 5, { side: 'r', type: 'P', hidden: false, role: 'P' }]]);
  const { find: f2 } = await rootOf(spec, t, []);
  assert.ok(Math.abs(f2('f9→e8').pen) < 1e-9 && Math.abs(f2('h9→g7').pen) < 1e-9, `${f2('f9→e8').pen} ${f2('h9→g7').pen}`);
});

test('step 17: one Rook + the enemy King able to step onto the file (mặt Tướng) is a danger', async () => {
  // Red King e0 with f0 empty (its Advisor gone) → can step to f0 and face f9: our King could not recapture
  const s = startWith([[0, 9, null], [8, 9, null], [5, 9, null], [5, 4, RED_R]]);
  const { find } = await rootOf('search:depth=1,strengthGap=0,revealTopKRoot=0', s, []);
  assert.ok(find('f9→e8').pen >= 0.5 - 1e-9 && find('h9→g7').pen <= -0.4 + 1e-9, `${find('f9→e8').pen} ${find('h9→g7').pen}`);
});

test('step 17: game 2026-11-19 move 18 – one Rook on the f-file is no danger, f9→e8 gets no bonus any more', async () => {
  const G = 'Đỏ: [úp Mã]→Xe b0→c2 Đen: [úp Tốt]→Xe e6→e5 Đỏ: Xe c2→e2 Đen: [úp Tốt]→Tốt i6→i5 Đỏ: [úp Tốt]→Xe c3→c4 Đen: [úp Tốt]→Mã c6→c5 Đỏ: [úp Tốt]→Tốt e3→e4 Đen: Xe e5→g5 Đỏ: Tốt e4→e5 Đen: [úp Tượng]→Tượng c9→e7 Đỏ: [úp Tốt]→Mã g3→g4 Đen: [úp Mã]→Pháo b9→c7 Đỏ: Xe c4→f4 Đen: [úp Mã]→Tượng h9→g7 Đỏ: Xe e2→d2 Đen: Xe g5→e5 ăn Tốt Đỏ: [úp Tượng]→Tốt c0→e2';
  const { s, history } = replayLog(G, 17);
  const { find } = await rootOf('search:depth=2,revealTopKRoot=0', J.viewFor(s, 'b'), history);
  assert.ok(Math.abs(find('f9→e8').pen) < 1e-9, `pen ${find('f9→e8').pen}`);
  const { find: old } = await rootOf('search-v12:depth=2,revealTopKRoot=0', J.viewFor(s, 'b'), history);
  assert.strictEqual(old('f9→e8').pen, -1, 'the old rule 6 gave it +1');
  const r = await bots.resolve('search:depth=4').chooseMove(J.viewFor(s, 'b'), J, { ...ctx('b'), history });
  assert.notStrictEqual(name(r.move), 'f9→e8');
});

// ── step 21 (book "Bí quyết trở thành cao thủ cờ úp", user 2026-12-04) ──
test('step 21 eval: Pawns in the own palace, Elephant lattices, trapped pieces by role/value/phase, pháo đáy', () => {
  const E = bots.lib.eval, W = E.resolveWeights(bots.get('search-book').params);
  const W0 = E.resolveWeights(bots.get('search').params);
  const { Position } = bots.lib.fastpos;
  // own revealed Pawn on d8 (inside the palace): 1 − 1 = 0; palace centre unchanged (−1); outside the palace 1
  const s = board([[4, 0, 'b', 'K'], [4, 9, 'r', 'K'], [3, 8, 'r', 'P'], [4, 8, 'r', 'P'], [3, 6, 'r', 'P']]);
  close(E.pieceValue(s, J, J.idx(3, 8), W), 0);
  close(E.pieceValue(s, J, J.idx(4, 8), W), -1);
  close(E.pieceValue(s, J, J.idx(3, 6), W), 1);
  close(E.pieceValue(s, J, J.idx(3, 8), W0), 1);
  // Elephant lattices (Red): c4 = (2,6) reaches e0 / a0 / i0 ("chiếu tướng"), c2 = (2,7) reaches e1 ("soi tâm"),
  // c0 = (2,9) ordinary, b2 = (1,7) odd file ("méo"); Black mirrored
  close(E.elephantLattice('r', 2, 6, W), 0.5);
  close(E.elephantLattice('r', 2, 7, W), 0.5);
  close(E.elephantLattice('r', 2, 9, W), 0);
  close(E.elephantLattice('r', 1, 7, W), -0.3);
  close(E.elephantLattice('b', 4, 8, W), 0.5);      // e1 for Black = Red's palace centre
  close(E.elephantLattice('b', 0, 9, W), 0.5);      // Red's Rook corner a0 … on Black's "chiếu tướng" lattice? (4,9)
  close(E.elephantLattice('b', 2, 0, W), 0);
  // trapped: endgame × 2, a Rook/Cannon-square piece × 1.5, × expected value / 3
  const hs = () => ({ base: 3, pawnProb: 0 });
  close(E.trapTerm(W, 'endgame', 1, 1, 0, 0, hs, hs), 0.3 * 2 * 1.5);
  close(E.trapTerm(W, 'opening', 2, 0, 1, 0, () => ({ base: 4.5, pawnProb: 0 }), hs), 0.3 * (3 - 1));
  close(E.trapTerm(W0, 'endgame', 2, 1, 1, 1, hs, hs), 0.3);
  // pháo đáy: Red Cannon a0 = (0,9), screen a3 = (0,6), Black hidden piece on a6 = (0,3)
  const t = board([[4, 0, 'b', 'K'], [4, 9, 'r', 'K'], [0, 9, 'r', 'C'], [0, 6, 'r', 'P'], [1, 3, 'b', 'P']]);
  t.board[J.idx(0, 3)] = { side: 'b', hidden: true, role: 'P', type: null };
  t.pools = { r: {}, b: { P: 1 } };
  assert.deepStrictEqual(E.backRankCannons(t.board, J, 'r', [0, 0]), [1, 1]);
  // the fast position gives the same (bit-identical) scores on these positions
  t.board[J.idx(2, 6)] = { side: 'r', type: 'E', hidden: false, role: 'E' };
  t.board[J.idx(3, 8)] = { side: 'r', type: 'P', hidden: false, role: 'P' };
  for (const st of [s, t]) {
    for (const side of [0, 1]) assert.strictEqual(new Position(J, st, W).evaluate(side), E.evaluate(st, J, side ? 'b' : 'r', W));
  }
});

test('step 21 root: "chiết quân" penalty by outcome, hidden-for-hidden Cannon swap once we are developed', async () => {
  const st = J.createGame({ seed: 3 });
  // b2 → b6 (hidden Cannon into the enemy Pawn row): old 1 × P(A/E/P) = 9/15, new P 0.5 + H 1 + E 1 → 13/30
  const pen = async (spec, s, mv) => (await rootOf(`${spec}${spec.includes(':') ? ',' : ':'}depth=1,revealTopKRoot=0`, s, [])).find(mv).pen;
  const d = await pen('search-book', st, 'b2→b6') - await pen('search', st, 'b2→b6');
  assert.ok(Math.abs(d - (13 / 30 - 9 / 15)) < 1e-5, `${d}`);                // pen is rounded to 6 digits
  // Red has a revealed Cannon and Horse (no Rook), its pool is much weaker: the raid b2xb9 is a swap, no penalty
  const s = J.createGame({ seed: 3 });
  s.board[J.idx(0, 6)] = { side: 'r', type: 'H', hidden: false, role: 'H' };
  s.board[J.idx(8, 6)] = { side: 'r', type: 'C', hidden: false, role: 'C' };
  s.pools.r = { ...s.pools.r, H: 1, C: 1 };
  close(await pen('search', s, 'b2→b9'), 1.5);                              // the step-7 raid malus
  close(await pen('search-book:raidOnlyFree=false', s, 'b2→b9'), 0);
  close(await pen('search-book', s, 'b2→b9'), 1.5);       // step 23 (user): no raid unless free, the swap rule included
  // raid hole: a random game (seed 918) where Black's h7xh0 lets Red attack one more of our hidden pieces
  const rnd = bots.seededRandom(95);
  let g = J.createGame({ seed: 918 });
  const ms = J.getLegalMoves(g);
  g = J.makeMove(g, ms[Math.floor(rnd() * ms.length)]);
  const holeRoot = async (spec) => (await rootOf(`${spec}${spec.includes(':') ? ',' : ':'}depth=1,revealTopKRoot=0`, g, [])).root
    .find((x) => J.squareName(x.from) === 'h7' && J.squareName(x.to) === 'h0').pen;
  close(await holeRoot('search-book') - await holeRoot('search-book:raidHoleMalus=0'), 0.25);   // (1.5 + 0.5) × 0.5 vs 1.5 × 0.5
});

// ── step 22 (user 2026-12-07) ──
test('step 22: a raid onto a hidden piece nobody can take back is not penalised; keep bonus ignores reveals', async () => {
  // start position without Black's a0 Rook-square piece: b2xb9 (hidden Cannon takes the hidden Horse-square piece b0)
  // cannot be answered by a recapture
  const s = J.createGame({ seed: 3 });
  s.board[J.idx(0, 0)] = null;
  s.pools.b = { ...s.pools.b, R: 1 };
  const pen = async (spec) => (await rootOf(`${spec}:depth=1,revealTopKRoot=0`, s, [])).find('b2→b9').pen;
  close(await pen('search-v21'), 1.5);
  close(await pen('search'), 0);
  // the full start position: b0 is defended by the hidden a0 piece → still penalised
  const st = J.createGame({ seed: 3 });
  close((await rootOf('search:depth=1,revealTopKRoot=0', st, [])).find('b2→b9').pen, 1.5);
  // keep bonus 'lost': a quiet reveal changes nothing, losing a hidden piece costs hiddenKeepBonus
  const lv = bots.resolve('level-4-full:depth=2,debug=true');
  const r = await lv.chooseMove(J.viewFor(st, 'r'), J, { side: 'r', random: () => 0.5, now: () => 0, timeBudgetMs: 1e9, history: [] });
  const old = await bots.resolve('level-4-full:depth=2,debug=true,hiddenKeepMode=board').chooseMove(J.viewFor(st, 'r'), J,
    { side: 'r', random: () => 0.5, now: () => 0, timeBudgetMs: 1e9, history: [] });
  // with the old count the reveal itself cost 0.3 at every leaf: its score is now at least 0.3 higher
  const rv = (res) => res.info.root.find((x) => J.squareName(x.from) === 'a3' && J.squareName(x.to) === 'a4').score;
  assert.ok(rv(r) - rv(old) >= 0.3 - 1e-6, `${rv(r)} vs ${rv(old)}`);
});

test('step 22: fast tree = reference tree with the keep bonus (lost mode) and the book rules', async () => {
  for (let g = 0; g < 3; g++) {
    const rnd = bots.seededRandom(40 + g);
    let s = J.createGame({ seed: 60 + g });
    for (let i = 0; i < 8 + 6 * g; i++) { const ms = J.getLegalMoves(s); s = J.makeMove(s, ms[Math.floor(rnd() * ms.length)]); }
    const v = J.viewFor(s, s.turn);
    const ctx = () => ({ side: s.turn, random: () => 0.5, now: () => 0, timeBudgetMs: 1e9, history: [] });
    const a = await bots.resolve('level-4-book:depth=3').chooseMove(J.cloneState(v), J, ctx());
    const b = await bots.resolve('level-4-book:depth=3,fast=false').chooseMove(J.cloneState(v), J, ctx());
    assert.deepStrictEqual([a.move.from, a.move.to, a.info.score], [b.move.from, b.move.to, b.info.score], `game ${g}`);
  }
});

// ── step 26 (user 2026-12-09; game test/games/2026-12-09-a.txt, seed 3247204566) ──
test('step 26: a checking reveal is never pruned (defence #39 and attack #40), repeat-move malus only in the opening', async () => {
  const best = async (spec, s, history) => name((await bots.resolve(spec).chooseMove(J.cloneState(s), J,
    { side: s.turn, random: () => 0.5, now: () => 0, timeBudgetMs: 1e9, history })).move);
  // #39 Red: Black's Pháo i0 waits on Red's back rank, the hidden Cannon h7 can fly to h0 as its screen (mate if it is a
  // Pawn). Only Xe i5→h5 blocks the h-file; the old tree pruned h7→h0 (low reveal priority) and played Xe g3→g4
  let { s, history } = gamePos('2026-12-09-a.txt', 38);
  assert.strictEqual(await best('search-v25:depth=5', s, history), 'g3→g4');
  assert.strictEqual(await best('search:depth=5', s, history), 'i5→h5');
  // #40 Black finds the flying hidden Cannon itself (it was pruned even at the root before)
  ({ s, history } = gamePos('2026-12-09-a.txt', 39));
  assert.strictEqual(await best('search:depth=3', s, history), 'h7→h0');
  assert.notStrictEqual(await best('search-v25:depth=3', s, history), 'h7→h0');
  // #38 (middlegame): the third move in a row of Black's Cannon (h0→i0) is no longer penalised
  ({ s, history } = gamePos('2026-12-09-a.txt', 37));
  const pen = async (spec) => (await rootOf(`${spec}:depth=1,revealTopKRoot=0`, s, history)).find('h0→i0').pen;
  close(await pen('search-v25') - await pen('search'), 0.6);
});

// ── step 24 / 25 (user 2026-12-08) ──
test('step 24 king danger: attackers on the palace now / one move away; step 25 piece-square tables', () => {
  const E = bots.lib.eval, W = E.resolveWeights({ ...bots.get('search').params, kingDanger: 0.3, kingDangerXray: 0.5, pst: 1 });
  // Black Rook d5 = (3,4) on the d-file → attacks d1..d0 of Red's palace now (2); Black Cannon e7 = (4,2) with no
  // screen → one move away (x-ray); Black Horse c2 = (2,7) with its leg c1? (2,8) free → attacks d0 = (3,9)
  const s = board([[4, 0, 'b', 'K'], [4, 9, 'r', 'K'], [3, 4, 'b', 'R'], [4, 2, 'b', 'C'], [2, 7, 'b', 'H']]);
  close(E.palaceAttackUnits(s.board, J, 'r', W), 1 + 0.5 + 1);
  close(E.palaceAttackUnits(s.board, J, 'b', W), 0);
  close(E.kingDangerScore(s, J, 'b', W), Math.min(4, 0.3 * 1.5 * 1.5));
  // a Red Horse h7 = (7,2) next to Black's palace scores more than on its own back rank; Pawn crossed in the centre
  assert.ok(E.pstRaw('H', 'r', 6, 2) > E.pstRaw('H', 'r', 1, 9));
  close(E.pstRaw('P', 'r', 4, 1), 0.3);
  close(E.pstRaw('P', 'b', 4, 8), 0.3);     // mirrored for Black
  close(E.pstRaw('P', 'r', 0, 3), 0);
});

// ── step 23 (user 2026-12-07; the two games of 2026-12-07 in test/games, replayed exactly from their seeds) ──
const LogT = require('../gamelog');
function gamePos(file, k) {
  const r = LogT.replay(require('fs').readFileSync(require('path').join(__dirname, 'games', file), 'utf8'));
  const st = r.states[k];
  return { s: J.viewFor(st, st.turn), history: r.states.slice(1, k + 1).map((h) => ({ from: h.lastMove.from, to: h.lastMove.to })) };
}
test('step 23: pháo trống bonus not through an enemy piece, quiet-check malus, raids only when free, second Rook', async () => {
  const pen = async (spec, file, k, mv) => { const { s, history } = gamePos(file, k); return (await rootOf(`${spec}:depth=1,revealTopKRoot=0`, s, history)).find(mv).pen; };
  // game a #37: Black Pháo e4 behind its own Rook e3 on Red's King file – not pháo trống; Sĩ f0→e1 got 3.0 and later
  // became the screen of Pháo e4xe2+ (the Rook e6 was lost)
  close(await pen('search-v22', '2026-12-07-a.txt', 36, 'f0→e1'), -3);
  assert.ok(await pen('search', '2026-12-07-a.txt', 36, 'f0→e1') >= 0);
  const { s, history } = gamePos('2026-12-07-a.txt', 36);
  assert.strictEqual(name((await rootOf('level-4-book:depth=4', s, history)).r.move), 'c0→a2');
  // game b #3: hidden Cannon raid b2xb9 onto a defended hidden piece with more Rooks out – no longer allowed
  close(await pen('search-v22', '2026-12-07-b.txt', 2, 'b2→b9'), 0);
  close(await pen('search', '2026-12-07-b.txt', 2, 'b2→b9'), 1.5);
  // game b #19: Black has a Rook out, Red none and a Rook in its pool → revealing the hidden Rook-square piece is free
  close(await pen('search-v22', '2026-12-07-b.txt', 18, 'i0→i1'), 1);
  close(await pen('search', '2026-12-07-b.txt', 18, 'i0→i1'), 0);
  // game b #55: the quiet Cannon check b5→b9 costs 0.3
  close(await pen('search', '2026-12-07-b.txt', 54, 'b5→b9') - await pen('search-v22', '2026-12-07-b.txt', 54, 'b5→b9'), 0.3);
});

(async () => {
  for (const [n, fn] of tests) { await fn(); console.log('✓', n); }
  console.log(`\n${tests.length} tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });

// game 2026-11-23 (seed 1060569501), moves 1–55: Black's Rook g3 is attacked by the Horse e2
const GAME_1123 = 'Đỏ: [úp Mã]→Pháo h0→g2 Đen: [úp Tốt]→Xe i6→i5 Đỏ: [úp Tốt]→Tốt i3→i4 Đen: Xe i5→e5 Đỏ: [úp Tượng]→Tốt g0→e2 Đen: [úp Tốt]→Tốt g6→g5 Đỏ: [úp Tốt]→Pháo c3→c4 Đen: [úp Tượng]→Tượng c9→a7 Đỏ: [úp Tốt]→Mã a3→a4 Đen: [úp Tốt]→Xe a6→a5 Đỏ: [úp Mã]→Tượng b0→c2 Đen: Tượng a7→c5 Đỏ: [úp Tốt]→Xe e3→e4 Đen: [úp Pháo]→Tốt b7→b3 Đỏ: [úp Pháo]→Xe b2→b1 Đen: Xe e5→e4 ăn Xe Đỏ: Tượng c2→e4 ăn Xe Đen: Xe a5→b5 Đỏ: Pháo c4→c6 ăn Mã (úp) Đen: [úp Xe]→Pháo a9→a4 ăn Mã Đỏ: [úp Xe]→Tốt a0→a4 ăn Pháo Đen: [úp Mã]→Tượng b9→c7 Đỏ: Tượng e4→g6 Đen: [úp Mã]→Tốt h9→i7 Đỏ: Pháo g2→g5 ăn Tốt Đen: Xe b5→b6 Đỏ: Tượng g6→e4 Đen: [úp Tốt]→Sĩ e6→e5 Đỏ: Pháo g5→g6 Đen: Xe b6→b4 Đỏ: Tốt e2→e3 Đen: [úp Pháo]→Sĩ h7→h3 Đỏ: Pháo g6→e6 Đen: [úp Xe]→Mã i9→i8 Đỏ: Xe b1→f1 Đen: Xe b4→a4 ăn Tốt Đỏ: Tượng e4→g6 Đen: Xe a4→f4 Đỏ: Xe f1→b1 Đen: Mã i8→g7 Đỏ: Xe b1→b3 ăn Tốt Đen: Mã g7→e6 ăn Pháo Đỏ: Pháo c6→b6 Đen: Tượng c5→e7 Đỏ: Pháo b6→b9 Đen: Tượng e7→c9 Đỏ: Xe b3→b6 Đen: Xe f4→f6 Đỏ: Tượng g6→e4 Đen: [úp Tượng]→Tốt g9→e7 Đỏ: Xe b6→b5 Đen: Xe f6→f3 Đỏ: Xe b5→b3 Đen: Xe f3→g3 ăn Tốt (úp) Đỏ: [úp Tượng]→Mã c0→e2';
test('root ties: a penalised move that only failed low does not overtake the best move (game 2026-11-23 #56)', async () => {
  // (alpha + pen) - pen came out 1 ulp above alpha → Mã e6→g7 replaced Xe g3→f3 and the Rook was lost
  const { s, history } = replayLog(GAME_1123, 55);
  const play = (spec) => bots.resolve(spec).chooseMove(J.viewFor(s, s.turn), J, { ...ctx(s.turn), history });
  const old = await play('level-4-v16:depth=8,rootEps=0,hangPrune=false');
  const r = await play('level-4-v16:depth=8,hangPrune=false');
  assert.strictEqual(name(old.move), 'e6→g7', 'the old root loop picks the fail-low move');
  assert.ok(name(r.move).startsWith('g3→'), `the Rook is saved (played ${name(r.move)})`);
});

test('hangPrune: a quiet move that gives the piece away is recognised (hidden Pawn into a revealed Pawn\'s mouth, undefended square)', () => {
  const S = bots.lib.search;
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  const mv = (a, b) => ({ from: sq(a), to: sq(b) });
  let s = J.createGame({ seed: 5 });
  s = J.makeMove(s, mv('a3', 'a4'), { revealAs: 'P' });          // Red Pawn revealed on a4, facing a5
  assert.strictEqual(S.hangingMove(J, s, mv('a6', 'a5')), true, 'hidden a6 steps into the Pawn\'s mouth (defended, still a loss)');
  assert.strictEqual(S.hangingMove(J, s, mv('c6', 'c5')), false, 'c5 is not attacked');
  assert.strictEqual(S.hangingMove(J, s, mv('e9', 'e8')), false, 'King moves never count');
  s = J.makeMove(s, mv('c6', 'c5'), { revealAs: 'P' });
  s = J.makeMove(s, mv('b2', 'b1'), { revealAs: 'R' });
  s = J.makeMove(s, mv('b7', 'b4'), { revealAs: 'C' });
  assert.strictEqual(S.hangingMove(J, s, mv('c3', 'c4')), true, 'hidden c3 steps into the revealed c5 Pawn');
  assert.strictEqual(S.hangingMove(J, s, mv('b1', 'h1')), true, 'Rook onto h1: the hidden h7 Cannon hits it over h2, nothing defends');
  assert.strictEqual(S.hangingMove(J, s, mv('b1', 'd1')), false);
  assert.strictEqual(S.hangingMove(J, s, mv('g3', 'g4')), false);
});

// game 2026-11-27 (seed 46016344), moves 1–84: the bot (Red) played #85 Tốt i5→h5 at depth 8 – the h-file opened and the
// Horse h1 got trapped; depth 9 (within the node budget) plays Pháo d1→d3
const GAME_1127 = 'Đỏ: [úp Mã]→Mã b0→c2 Đen: [úp Tốt]→Xe i6→i5 Đỏ: [úp Tốt]→Mã g3→g4 Đen: Xe i5→g5 Đỏ: Mã g4→f2 Đen: [úp Tốt]→Pháo c6→c5 Đỏ: [úp Tốt]→Tốt a3→a4 Đen: [úp Tốt]→Tượng e6→e5 Đỏ: [úp Tốt]→Pháo c3→c4 Đen: [úp Tượng]→Tốt c9→e7 Đỏ: Mã f2→e4 Đen: Xe g5→g0 ăn Tượng (úp) Đỏ: Mã e4→c5 ăn Pháo Đen: [úp Tốt]→Tốt g6→g5 Đỏ: Mã c5→b7 ăn Mã (úp) Đen: [úp Pháo]→Tốt h7→b7 ăn Mã Đỏ: Pháo c4→c9 Đen: [úp Sĩ]→Sĩ d9→e8 Đỏ: Mã c2→e1 Đen: Xe g0→g4 Đỏ: Pháo c9→a9 ăn Sĩ (úp) Đen: [úp Mã]→Tượng b9→c7 Đỏ: Pháo a9→b9 Đen: [úp Mã]→Mã h9→g7 Đỏ: [úp Tượng]→Tốt c0→e2 Đen: Tượng e5→c3 Đỏ: Pháo b9→f9 ăn Tốt (úp) Đen: Tướng e9→f9 ăn Pháo Đỏ: [úp Pháo]→Sĩ h2→h7 Đen: Mã g7→f5 Đỏ: [úp Pháo]→Pháo b2→d2 Đen: Xe g4→d4 Đỏ: Pháo d2→a2 Đen: Tốt g5→g4 Đỏ: Sĩ h7→g8 Đen: Tướng f9→e9 Đỏ: Pháo a2→a6 ăn Xe (úp) Đen: Mã f5→h4 Đỏ: Mã e1→g0 Đen: Tốt g4→f4 Đỏ: [úp Tốt]→Xe i3→i4 Đen: [úp Xe]→Pháo i9→i4 ăn Xe Đỏ: [úp Xe]→Tốt i0→i4 ăn Pháo Đen: Mã h4→f3 Đỏ: Mã g0→f2 Đen: Tốt f4→g4 Đỏ: Pháo a6→i6 Đen: Tốt g4→g3 Đỏ: Pháo i6→i9 Đen: [úp Tượng]→Tốt g9→i7 Đỏ: Sĩ g8→h9 Đen: Sĩ e8→f9 Đỏ: Sĩ h9→i8 Đen: Tướng e9→e8 Đỏ: Tốt i4→i5 Đen: Tốt g3→g2 Đỏ: [úp Mã]→Sĩ h0→g2 ăn Tốt Đen: Mã f3→h4 Đỏ: [úp Tốt]→Tốt e3→e4 Đen: Mã h4→g2 ăn Sĩ Đỏ: Mã f2→g4 Đen: Tướng e8→d8 Đỏ: [úp Sĩ]→Tốt f0→e1 Đen: Xe d4→e4 ăn Tốt Đỏ: Mã g4→e3 Đen: Xe e4→h4 Đỏ: Mã e3→g2 ăn Mã Đen: Xe h4→g4 Đỏ: Mã g2→f0 Đen: Xe g4→g0 Đỏ: Pháo i9→i7 ăn Tốt Đen: Tướng d8→e8 Đỏ: Pháo i7→f7 Đen: Sĩ f9→g8 Đỏ: Pháo f7→f3 Đen: Xe g0→g3 Đỏ: Pháo f3→f4 Đen: Xe g3→f3 Đỏ: Pháo f4→d4 Đen: Tướng e8→f8 Đỏ: Mã f0→h1 Đen: Xe f3→f1 Đỏ: Pháo d4→d1 Đen: Xe f1→f5 Seed: 46016344';
test('predictSafetyLate: with few pieces the battery-saving bot starts the depth it can still afford (game 2026-11-27 #85)', async () => {
  const r = require('../gamelog').replay(GAME_1127);
  assert.ok(r.exact);
  const s = r.states[84];
  const history = r.states.slice(1).map((x) => ({ from: x.lastMove.from, to: x.lastMove.to }));
  // maxTimeMs: only the node budget forecast decides (no wall-clock dependence)
  const play = (spec) => bots.resolve(spec).chooseMove(J.viewFor(s, 'r'), J, { ...ctx('r'), history, timeBudgetMs: 60000 });
  // step 26 off: with checking reveals kept, even the old forecast finds d1→d3 here – this test isolates the forecast
  const off26 = ',checkRevealKeep=false,repeatOpeningOnly=false';
  const old = await play(`level-4-v16:maxTimeMs=60000,predictSafetyLate=0${off26}`);
  const now = await play(`level-4-v16:maxTimeMs=60000${off26}`);
  assert.strictEqual(name(old.move), 'i5→h5');
  assert.strictEqual(old.info.depth, 8);
  assert.strictEqual(name(now.move), 'd1→d3');
  assert.ok(now.info.depth >= 9 && now.info.nodes <= 1200000, `depth ${now.info.depth}, ${now.info.nodes} nodes`);
});

// ── step 19 (user, 2026-11-30): hidden pieces ──
test('step 19 eval: hidden Rook/Cannon bonus, hidden Pawn held by a revealed Pawn = 1, hidden Advisor behind its own piece', () => {
  // step 21 terms off (the Elephant lattice changes the expected value of hidden pieces by square)
  const E = bots.lib.eval, W = E.resolveWeights({ ...bots.get('search').params, ...bots.lib.search.STEP21_OFF });
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  let s = J.createGame({ seed: 3 });
  s = J.makeMove(s, { from: sq('a3'), to: sq('a4') }, { revealAs: 'P' });     // Red Pawn on a4 holds the hidden a6
  const v = (n) => E.pieceValue(s, J, sq(n), W);
  close(v('a6'), 1);
  close(v('a9') - v('c6'), 1.5);                                             // hidden Rook square (c6: plain expected value)
  close(v('b7') - v('c6'), 0.75);                                            // hidden Cannon square
  s = J.makeMove(s, { from: sq('e9'), to: sq('e8') });                       // Black King on e8: blocks d9 / f9
  close(v('d9'), v('g6') - 0.5);                                             // the King can step away: 1 move → −0.5
});

test('step 19 root rules: revealed Horse/Rook trading for a defended hidden piece, revealing the hidden Rook', async () => {
  const pos = (pool, defended = true, mover = 'H') => {
    const s = board([[3, 9, 'r', 'K'], [4, 0, 'b', 'K'], ...(defended ? [[2, 1, 'b', 'R']] : []),
      mover === 'H' ? [1, 5, 'r', 'H'] : [2, 5, 'r', 'R']]);
    s.board[J.idx(2, 3)] = { side: 'b', hidden: true, role: 'P', type: null };   // hidden piece on c6
    s.pools = { r: {}, b: pool };
    return s;
  };
  const pen = async (s, mv) => (await rootOf('search:depth=1,revealTopKRoot=0', s, [])).find(mv).pen
    - (await rootOf('search-v16:depth=1,revealTopKRoot=0', s, [])).find(mv).pen;
  close(await pen(pos({ P: 3, E: 1 }), 'b4→c6'), 1.5);                      // no hidden Rook left: no trade
  close(await pen(pos({ P: 2, R: 2 }), 'b4→c6'), 0);                         // P(Rook) = 1/2 > 1/3: trade allowed
  close(await pen(pos({ P: 3, E: 1 }, false), 'b4→c6'), 0);                 // free capture
  close(await pen(pos({ P: 2, R: 2 }, true, 'R'), 'c4→c6'), 1.5);           // a revealed Rook never trades
  const st = J.createGame({ seed: 3 });
  close(await pen(st, 'a0→a1'), 1);                                          // quiet reveal of the hidden Rook
  close(await pen(st, 'b2→b1'), 0.5);                                        // … of the hidden Cannon
});

test('earlyQuietMalus: with many hidden pieces on the board a quiet move of a revealed piece is penalised', async () => {
  const sq = (n) => J.idx('abcdefghi'.indexOf(n[0]), 9 - Number(n[1]));
  let s = J.createGame({ seed: 3 });
  s = J.makeMove(s, { from: sq('b2'), to: sq('b1') }, { revealAs: 'R' });
  s = J.makeMove(s, { from: sq('i6'), to: sq('i5') }, { revealAs: 'P' });
  const pen = async (spec) => (await rootOf(spec, s, [])).find('b1→c1').pen;
  close((await pen('search:depth=1,revealTopKRoot=0')) - (await pen('search:depth=1,revealTopKRoot=0,earlyQuietMalus=0')), 0.4);
});

test('step 19 trade rule: a revealed Cannon does not trade itself for a defended hidden piece just because a Rook there would be strong (game 2026-12-01 #5)', async () => {
  // Pháo g6xa6 (hidden a6, defended by the hidden a9 Rook-square piece; Black's pool: 2 Rooks of 12) was allowed: the
  // "decisive Rook" test counted the Rook's own material. Now it costs 1.5 and the bot reveals e3→e4 instead.
  const r = require('../gamelog').replay('Đỏ: [úp Mã]→Pháo h0→g2 Đen: [úp Tốt]→Tốt i6→i5 Đỏ: Pháo g2→g6 ăn Tốt (úp) Đen: [úp Tốt]→Tốt c6→c5 Seed: 1556245524');
  const s = r.states[4];
  const { find } = await rootOf('level-4-full:depth=3', J.viewFor(s, 'r'), r.states.slice(1).map((x) => ({ from: x.lastMove.from, to: x.lastMove.to })));
  close(find('g6→a6').pen, 1.5);
});

// game 2026-12-01 (seed 1556245524), moves 1–72: Red is mated whatever it does (no Rook left in its pool)
const GAME_1201 = 'Đỏ: [úp Mã]→Pháo h0→g2 Đen: [úp Tốt]→Tốt i6→i5 Đỏ: Pháo g2→g6 ăn Tốt (úp) Đen: [úp Tốt]→Tốt c6→c5 Đỏ: Pháo g6→a6 ăn Tượng (úp) Đen: [úp Xe]→Tốt a9→a6 ăn Pháo Đỏ: [úp Tốt]→Tượng e3→e4 Đen: [úp Mã]→Sĩ b9→c7 Đỏ: [úp Tốt]→Tốt a3→a4 Đen: [úp Mã]→Sĩ h9→g7 Đỏ: Tượng e4→g6 Đen: [úp Tốt]→Mã e6→e5 Đỏ: [úp Mã]→Xe b0→a2 Đen: [úp Tượng]→Xe g9→e7 Đỏ: [úp Tượng]→Sĩ c0→e2 Đen: Mã e5→g6 ăn Tượng Đỏ: [úp Tốt]→Sĩ g3→g4 Đen: [úp Sĩ]→Tượng f9→e8 Đỏ: [úp Sĩ]→Tốt d0→e1 Đen: [úp Pháo]→Pháo h7→h4 Đỏ: [úp Tượng]→Xe g0→i2 Đen: Mã g6→e5 Đỏ: Sĩ g4→f3 Đen: Tốt c5→c4 Đỏ: Xe a2→a3 Đen: Tốt c4→d4 Đỏ: Xe a3→b3 Đen: [úp Pháo]→Tốt b7→b2 ăn Pháo (úp) Đỏ: Xe b3→b2 ăn Tốt Đen: [úp Tượng]→Pháo c9→a7 Đỏ: [úp Tốt]→Mã i3→i4 Đen: Tốt i5→i4 ăn Mã Đỏ: [úp Tốt]→Mã c3→c4 Đen: Mã e5→c4 ăn Mã Đỏ: Xe b2→b7 Đen: Pháo a7→a9 Đỏ: Xe i2→i1 Đen: Tốt i4→i3 Đỏ: Xe b7→a7 Đen: Pháo a9→c9 Đỏ: Xe i1→g1 Đen: Sĩ g7→f6 Đỏ: Xe a7→a6 ăn Tốt Đen: Sĩ c7→d6 Đỏ: Xe g1→g4 Đen: Pháo h4→h6 Đỏ: Xe a6→a9 Đen: Pháo c9→c6 Đỏ: Xe g4→d4 ăn Tốt Đen: Mã c4→b6 Đỏ: Xe d4→h4 Đen: Pháo h6→g6 Đỏ: Xe h4→b4 Đen: Sĩ d6→c5 Đỏ: Xe b4→b5 Đen: Xe e7→e5 Đỏ: Tốt a4→a5 Đen: Sĩ f6→e7 Đỏ: Tốt a5→a6 Đen: Mã b6→c8 Đỏ: Xe a9→d9 ăn Mã (úp) Đen: Tướng e9→d9 ăn Xe Đỏ: Xe b5→b9 Đen: Tướng d9→d8 Đỏ: Xe b9→i9 ăn Xe (úp) Đen: Xe e5→d5 Đỏ: Xe i9→i3 ăn Tốt Đen: Pháo g6→a6 ăn Tốt Đỏ: [úp Pháo]→Tượng h2→h8 Đen: Pháo a6→b6 Đỏ: Xe i3→i9 Đen: Pháo b6→b0 Đỏ: Xe i9→d9 Đen: Tướng d8→d9 ăn Xe Đỏ: Sĩ e2→d3 Seed: 1556245524';
test('lostFallback: when every move is lost, the move of the last iteration that still told them apart (game 2026-12-01 #73)', async () => {
  const r = require('../gamelog').replay(GAME_1201.split(' Đen: Tướng d8→d9')[0] + ' Seed: 1556245524');
  const s = r.states[72];
  const history = r.states.slice(1, 73).map((x) => ({ from: x.lastMove.from, to: x.lastMove.to }));
  // the bot as it was then (step 23 off – its quiet-check malus changes this lost position's choice)
  const OFF23 = 'antiEmptyEnemyStop=false,quietCheckMalus=0,backForthMalus=0,raidOnlyFree=false,secondRookFree=false';
  const play = (spec) => bots.resolve(`${spec},${OFF23}`).chooseMove(J.viewFor(s, 'r'), J, { ...ctx('r'), history });
  assert.strictEqual(name((await play('level-4-full:depth=8,lostFallback=false')).move), 'i9→d9', 'the Rook is thrown away');
  assert.ok(['e2→d1', 'e2→d3'].includes(name((await play('level-4-full:depth=8')).move)));
});
