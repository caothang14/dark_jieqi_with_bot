// Run: node test/gamelog.test.js – game log (biên bản): format, parse, replay for the review feature
const assert = require('assert');
const J = require('../engine');
const L = require('../gamelog');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

/** A random game of n plies from a seed (each move chosen with a simple LCG). */
function randomGame(seed, n) {
  let s = J.createGame({ seed });
  const states = [s];
  let r = seed;
  for (let i = 0; i < n && !s.result; i++) {
    const moves = J.getLegalMoves(s);
    r = (r * 1103515245 + 12345) >>> 0;
    s = J.makeMove(s, moves[r % moves.length]);
    states.push(s);
  }
  return states;
}

test('format → parse → replay gives back the same game (exact with the seed)', () => {
  for (const seed of [11, 22, 33, 44]) {
    const states = randomGame(seed, 80);
    const infos = states.map((_, i) => (i % 2 ? { depth: 3 + (i % 4), score: -1.5 + i / 10, timeMs: 100 + i } : null));
    const text = L.formatGame(states, infos);
    const r = L.replay(text);
    assert.strictEqual(r.exact, true, `seed ${seed}`);
    assert.strictEqual(r.seed, seed);
    assert.strictEqual(r.states.length, states.length);
    assert.strictEqual(r.states.at(-1).key, states.at(-1).key, 'same final position (key includes the pools)');
    assert.deepStrictEqual(r.infos[1], { depth: 3 + 1, score: +(-1.5 + 0.1).toFixed(10), timeMs: 101 });
  }
});

test('the page format (info stuck to the move) and old one-line logs parse too', () => {
  const p = L.parse('Đỏ: [úp Tốt]→Pháo e3→e4d3 · 0 · 396ms Đen: [úp Tượng]→Pháo g9→e7 Đỏ: Pháo e4→e7 ăn Pháod4 · +1.29 · 1487ms\nSeed: 42');
  assert.strictEqual(p.moves.length, 3);
  assert.strictEqual(p.seed, 42);
  assert.deepStrictEqual(p.moves[0].info, { depth: 3, score: 0, timeMs: 396 });
  assert.strictEqual(p.moves[0].role, 'P');
  assert.strictEqual(p.moves[0].type, 'C');
  assert.strictEqual(p.moves[1].info, null);
  assert.strictEqual(p.moves[2].cap, 'C');
  assert.deepStrictEqual(p.moves[2].info, { depth: 4, score: 1.29, timeMs: 1487 });
});

test('without the seed (or a wrong one) the logged identities are forced; unknown captures are guessed consistently', () => {
  const states = randomGame(7, 100);
  const text = L.formatGame(states, []);
  const noSeed = L.replay(text.replace(/Seed: \d+/, ''));
  assert.strictEqual(noSeed.exact, false);
  assert.strictEqual(noSeed.states.length, states.length);
  for (let i = 1; i < states.length; i++) {
    assert.strictEqual(J.toAscii(noSeed.states[i]), J.toAscii(states[i]), `same board after ply ${i}`);
  }
  // hide every hidden capture's identity, as the page does for the bot's captures during a game
  const hidden = text.replace(/ ăn (Sĩ|Tượng|Mã|Xe|Pháo|Tốt) \(úp\)/g, ' ăn quân úp');
  assert.notStrictEqual(hidden, text, 'the test game has hidden captures');
  assert.strictEqual(L.replay(hidden).exact, true, 'with the seed: still exact');
  const guessed = L.replay(hidden.replace(/Seed: \d+/, 'Seed: 1'));
  assert.ok(guessed.unknown > 0);
  assert.strictEqual(guessed.states.length, states.length);
});

test('viewer: hidden captures by the other side are written "ăn quân úp"', () => {
  const states = randomGame(7, 100);
  const full = L.formatGame(states, []);
  for (const viewer of ['r', 'b']) {
    const text = L.formatGame(states, [], viewer);
    const lines = text.split('\n');
    states.slice(1).forEach((s, k) => {
      const m = s.lastMove;
      if (m.captured && m.captured.wasHidden) assert.strictEqual(/ăn quân úp/.test(lines[k]), m.side !== viewer, lines[k]);
    });
    assert.strictEqual(L.replay(text).exact, true);
  }
  assert.ok(!/quân úp/.test(full));
});

test('a log that cannot be replayed gives a Vietnamese error with the move number', () => {
  assert.throws(() => L.replay('Đỏ: Xe a0→a5'), /Nước 1 .*không hợp lệ/);
  assert.throws(() => L.replay('xin chào'), /Không tìm thấy nước đi/);
  assert.throws(() => L.replay('Đỏ: [úp Tốt]→Tốt a3→a4 Đỏ: Tốt a4→a5'), /Nước 2/);
});

(async () => {
  for (const [n, fn] of tests) { await fn(); console.log('✓', n); }
  console.log(`\n${tests.length} tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });
