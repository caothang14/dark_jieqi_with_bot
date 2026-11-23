/*
 * Game log (biên bản) in the UI's Vietnamese notation: format a game, parse a pasted log, replay it.
 * Pure logic for the browser (window.JieqiLog) and Node (require). Depends on engine.js (window.Jieqi / require).
 *
 * A log line: "Đỏ: [úp Tốt]→Pháo e3→e4 ăn Mã (úp) d3 · +1.29 · 396ms"
 *   [úp X]→Y  hidden piece on an X square revealed as Y;  "ăn quân úp" = captured hidden piece of unknown identity
 *   the bot info "d3 · +1.29 · 396ms" is optional (may stick to the move: "e4d3 · …", as copied from the page).
 * A "Seed: N" line anywhere in the text gives the game's seed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.JieqiLog = factory(root.Jieqi);
}(typeof self !== 'undefined' ? self : this, function (J) {
  'use strict';
  const T = { 'Tướng': 'K', 'Sĩ': 'A', 'Tượng': 'E', 'Mã': 'H', 'Xe': 'R', 'Pháo': 'C', 'Tốt': 'P' };
  const NAMES = '(Tướng|Sĩ|Tượng|Mã|Xe|Pháo|Tốt)';
  const LINE = new RegExp(`(Đỏ|Đen): (?:\\[úp ${NAMES}\\]→)?${NAMES} ([a-i]\\d)→([a-i]\\d)`
    + `(?: ăn (?:${NAMES}( \\(úp\\))?|quân úp))?`
    + '(?:\\s*d(\\d+)(?: · ([+-]?\\d+(?:\\.\\d+)?))?(?: · (\\d+)ms)?)?', 'g');
  const sq = (s) => J.idx('abcdefghi'.indexOf(s[0]), 9 - Number(s[1]));

  /** One log line for the move that produced `state` (state.lastMove). hideCapture: the capture's identity is unknown. */
  function moveText(state, hideCapture = false) {
    const m = state.lastMove;
    const side = m.side === 'r' ? 'Đỏ' : 'Đen';
    const who = m.wasHidden ? `[úp ${J.NAMES_VI[m.role]}]→${J.NAMES_VI[m.revealed]}` : J.NAMES_VI[m.type];
    const cap = !m.captured ? ''
      : m.captured.wasHidden && hideCapture ? ' ăn quân úp'
        : ` ăn ${J.NAMES_VI[m.captured.type]}${m.captured.wasHidden ? ' (úp)' : ''}`;
    return `${side}: ${who} ${J.squareName(m.from)}→${J.squareName(m.to)}${cap}`;
  }

  /** Bot info as shown in the log: "d3 · +1.29 · 396ms". */
  function infoText(info) {
    if (!info) return '';
    return [info.depth != null && `d${info.depth}`, info.score != null && `${info.score > 0 ? '+' : ''}${info.score}`,
      info.timeMs != null && `${info.timeMs}ms`].filter(Boolean).join(' · ');
  }

  /**
   * Whole log of a game (states[0] = start) + the seed line, ready to paste back with parse().
   * viewer: only what this side knows (the identity of hidden pieces the other side captured is left out).
   */
  function formatGame(states, infos = [], viewer = null) {
    const lines = states.slice(1).map((s, k) => {
      const info = infoText(infos[k + 1]);
      const m = s.lastMove;
      const hide = !!(viewer && m.captured && m.captured.wasHidden && m.side !== viewer);
      return moveText(s, hide) + (info ? ` ${info}` : '');
    });
    return `${lines.join('\n')}\n\nSeed: ${states[0].seed}`;
  }

  /** Parse a pasted log → { moves: [{ side, role, type, from, to, cap, capHidden, capUnknown, info }], seed }. */
  function parse(text) {
    const moves = [];
    let m;
    LINE.lastIndex = 0;
    while ((m = LINE.exec(text))) {
      const info = m[8] != null ? { depth: Number(m[8]) } : null;
      if (info && m[9] != null) info.score = Number(m[9]);
      if (info && m[10] != null) info.timeMs = Number(m[10]);
      moves.push({
        side: m[1] === 'Đỏ' ? 'r' : 'b', role: m[2] ? T[m[2]] : null, type: T[m[3]], from: sq(m[4]), to: sq(m[5]),
        cap: m[6] ? T[m[6]] : null, capHidden: !!m[7], capUnknown: / ăn quân úp/.test(m[0]), info, text: m[0],
      });
    }
    const s = /Seed:\s*(\d+)/i.exec(text);
    return { moves, seed: s ? Number(s[1]) : null };
  }

  function checkPiece(state, mv, k) {
    const p = state.board[mv.from];
    const where = `Nước ${k + 1} (${mv.text})`;
    if (!p || p.side !== mv.side) throw new Error(`${where}: không có quân ${mv.side === 'r' ? 'Đỏ' : 'Đen'} ở ${J.squareName(mv.from)}`);
    if (p.hidden ? mv.role && p.role !== mv.role : p.type !== mv.type) throw new Error(`${where}: quân ở ${J.squareName(mv.from)} không khớp`);
    if (!J.getLegalMoves(state, { ignoreRepetition: true }).some((x) => x.from === mv.from && x.to === mv.to)) {
      throw new Error(`${where}: nước đi không hợp lệ`);
    }
    return p;
  }

  /** Replays with the seed only (every reveal drawn as in the real game); null as soon as an identity disagrees. */
  function replaySeeded(moves, seed) {
    let s = J.createGame({ seed });
    const states = [s];
    for (let k = 0; k < moves.length; k++) {
      const mv = moves[k];
      checkPiece(s, mv, k);
      const next = J.makeMove(s, { from: mv.from, to: mv.to }, { trusted: true });
      const lm = next.lastMove;
      if ((lm.wasHidden && lm.revealed !== mv.type) || (!lm.wasHidden && lm.type !== mv.type)) return null;
      if (lm.captured && !mv.capUnknown && (lm.captured.type !== mv.cap || !!lm.captured.wasHidden !== mv.capHidden)) return null;
      if (!lm.captured !== !(mv.cap || mv.capUnknown)) return null;
      states.push(s = next);
    }
    return states;
  }

  /** An identity for an unknown captured hidden piece of `side`: one the rest of the log does not need. */
  function spareType(state, moves, k, side) {
    const need = {};
    for (let i = k + 1; i < moves.length; i++) {
      const mv = moves[i];
      if (mv.side === side && mv.role) need[mv.type] = (need[mv.type] || 0) + 1;
      if (mv.side !== side && mv.capHidden && mv.cap) need[mv.cap] = (need[mv.cap] || 0) + 1;
    }
    const pool = state.pools[side];
    let best = null;
    for (const t of Object.keys(pool)) {
      const spare = pool[t] - (need[t] || 0);
      if (spare > 0 && (!best || spare > best.spare)) best = { t, spare };
    }
    return best ? best.t : undefined;
  }

  /** Replays with the identities written in the log forced; unknown captured identities are guessed (spareType). */
  function replayForced(moves, seed) {
    let s = J.createGame({ seed: seed || 1 });
    const states = [s];
    let unknown = 0;
    for (let k = 0; k < moves.length; k++) {
      const mv = moves[k];
      const p = checkPiece(s, mv, k);
      const opts = { trusted: true };
      if (p.hidden) opts.revealAs = mv.type;
      const t = s.board[mv.to];
      if (t && t.hidden) {
        if (mv.cap) opts.captureAs = mv.cap;
        else { opts.captureAs = spareType(s, moves, k, t.side); unknown++; }
      }
      try { s = J.makeMove(s, { from: mv.from, to: mv.to }, opts); } catch (e) {
        throw new Error(`Nước ${k + 1} (${mv.text}): ${e.message}`);
      }
      states.push(s);
    }
    return { states, unknown };
  }

  /**
   * Rebuild a game from a pasted log → { states, infos, seed, exact, unknown }.
   * exact: replayed from the seed and every logged identity matches (hidden pieces left on the board are the real
   * ones too). Otherwise the logged identities are forced (unknown = captured hidden pieces whose identity was not
   * in the log). Throws an Error with a Vietnamese message when the log cannot be replayed.
   */
  function replay(text) {
    const { moves, seed } = parse(text);
    if (!moves.length) throw new Error('Không tìm thấy nước đi nào trong biên bản.');
    let states = seed != null ? replaySeeded(moves, seed) : null;
    let unknown = 0;
    const exact = !!states;
    if (!states) ({ states, unknown } = replayForced(moves, seed));
    return { states, infos: [null, ...moves.map((m) => m.info)], seed, exact, unknown };
  }

  return { moveText, infoText, formatGame, parse, replay };
}));
