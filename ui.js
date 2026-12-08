/* UI for Cờ Tướng Úp – depends on Jieqi (engine.js), ChessClock (clock.js), JieqiBots (bots/registry.js + manifest). */
(async function () {
  'use strict';
  // Version tag of this page's files (index.html loads us as ui.js?v=…): bot files are loaded with the same tag, so
  // a browser never mixes a cached old file with new ones after an update
  const VERSION = (() => {
    try { return new URL(document.currentScript.src).searchParams.get('v') || ''; } catch (e) { return ''; }
  })();
  // Show the update time of this version (the ?v= tag is YYYYMMDD-HHMM, Vietnam time, set by npm run bump)
  {
    const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(VERSION);
    const el = document.getElementById('version');
    if (el) el.textContent = m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : 'bản chạy thử (không có mã phiên bản)';
  }
  const J = window.Jieqi;
  const ChessClock = window.ChessClock;
  const Bots = window.JieqiBots;
  const L = window.JieqiLog;
  const MIN_BOT_DELAY_MS = 350; // so a human can follow the bot's moves

  // Load the bots listed in the manifest (plain scripts, so it also works when opened via file://)
  const loadScript = (src) => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error(`Không nạp được ${src}`));
    document.head.appendChild(el);
  });
  for (const f of window.JieqiBotManifest || []) {
    try { await loadScript(`bots/${f}${VERSION ? `?v=${VERSION}` : ''}`); } catch (err) { console.error(err); }
  }
  // Bots think in a Web Worker (bots/worker.js) so the page stays responsive; main-thread fallback otherwise
  const botHost = window.JieqiBotWorker ? window.JieqiBotWorker.create() : null;
  if (botHost) botHost.start();
  const SIDE_VI = { r: 'Đỏ', b: 'Đen' };
  const REASON_VI = {
    checkmate: 'chiếu bí', stalemate: 'hết nước đi', timeout: 'hết giờ',
    resign: 'đối thủ chịu thua', agreement: 'hai bên đồng ý hoà',
    'illegal-move': 'đối thủ đi nước không hợp lệ', 'bot-error': 'bot đối thủ bị lỗi',
    'quiet-limit': '60 hiệp không ăn quân',
    repetition: 'lặp nước, không bên nào phạm luật',
  };
  // Loss reasons from repetition (Chinese rules) – phrased for the violating side
  const VIOLATION_VI = {
    'perpetual-check': 'chiếu dai',
    'perpetual-chase': 'đuổi bắt dai',
    'perpetual-mate-threat': 'doạ bí dai',
    'perpetual-attack': 'tấn công dai (chiếu/bắt/doạ bí xen kẽ)',
  };
  const LOW_TIME_MS = 10000;

  const $ = (id) => document.getElementById(id);
  const layer = $('layer');

  let history = [];       // stack of states; current = last
  let clockSnaps = [];    // clockSnaps[i] = both sides' remaining time at the start of history[i]
  let clock = null;
  let endResult = null;     // result not coming from the engine: timeout / resignation / agreed draw
  let revealedState = null; // copy with every hidden piece revealed, only for viewing after the game
  let pendingConfirm = null;
  let selected = -1;
  let paused = false;       // game paused ("Tạm dừng"): no moves, the bot waits, the clock (if any) stops
  let botThinking = false;
  let thinkId = 0;          // incremented to abandon the current bot computation
  let thinkingSpec = null;  // spec of the bot that is thinking
  let botInfos = [];        // botInfos[i] = info returned by the bot for the move that produced history[i]
  let reviewIdx = null;     // after the game: index in history of the position shown (null = the final position)
  let imported = null;      // { exact, unknown } when the game was opened from a pasted log
  const AUTO_STEP_MS = 1000;
  let autoPlay = false;     // review: step to the next move every AUTO_STEP_MS
  let autoTimer = null;
  const current = () => history[history.length - 1];
  const reviewing = () => reviewIdx !== null && reviewIdx < history.length - 1;
  const displayState = () => (reviewing() ? history[reviewIdx] : revealedState || current());
  const gameResult = () => current().result || endResult;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- Board grid ----------
  function drawGrid() {
    const g = $('lines');
    const L = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    let s = '';
    for (let y = 0; y < 10; y++) s += L(50, 50 + y * 100, 850, 50 + y * 100);
    for (let x = 0; x < 9; x++) {
      const px = 50 + x * 100;
      if (x === 0 || x === 8) s += L(px, 50, px, 950);
      else { s += L(px, 50, px, 450); s += L(px, 550, px, 950); }
    }
    s += L(350, 50, 550, 250) + L(550, 50, 350, 250) + L(350, 750, 550, 950) + L(550, 750, 350, 950);
    s += `<rect x="40" y="40" width="820" height="920" fill="none" stroke="#5a3a1a" stroke-width="5"/>`;
    g.innerHTML = s;
  }

  // The human's side is at the bottom (Black at the bottom = board rotated 180°)
  const flipped = () => bottomSide() === 'b';
  const pos = (i) => {
    const f = flipped(), x = f ? 8 - J.X(i) : J.X(i), y = f ? 9 - J.Y(i) : J.Y(i);
    return { left: `${((50 + x * 100) / 900) * 100}%`, top: `${((50 + y * 100) / 1000) * 100}%` };
  };
  const place = (el, i) => Object.assign(el.style, pos(i));

  // ---------- Clock ----------
  function readTimeControl() {
    const v = $('timeControl').value;
    if (v === 'custom') {
      const min = Math.max(1, Number($('customMin').value) || 1);
      const inc = Math.max(0, Number($('customInc').value) || 0);
      return { initialMs: min * 60e3, incrementMs: inc * 1e3 };
    }
    const [min, inc] = v.split('+').map(Number);
    return { initialMs: min * 60e3, incrementMs: inc * 1e3 };
  }

  function createClock() {
    if (clock) clock.stop();
    clock = new ChessClock({
      ...readTimeControl(),
      onTick: renderClocks,
      onTimeout: (side) => endGame({ winner: J.opp(side), reason: 'timeout' }),
    });
    $('tcNote').hidden = true;
  }

  function renderClocks() {
    for (const side of ['r', 'b']) {
      const el = side === 'r' ? $('clockR') : $('clockB');
      el.classList.toggle('off', !clock.enabled);
      if (!clock.enabled) continue;
      const ms = clock.remaining[side];
      el.querySelector('.time').textContent = ChessClock.format(ms);
      el.classList.toggle('active', clock.active === side);
      el.classList.toggle('paused', paused);
      el.classList.toggle('low', ms < LOW_TIME_MS);
      el.classList.toggle('flagged', clock.flagged === side);
    }
    const pauseBtn = $('pause');
    // any game in progress can be paused – also untimed games and before the first move (the clock may not run yet)
    pauseBtn.disabled = !paused && !!gameResult();
    pauseBtn.textContent = paused ? 'Tiếp tục' : 'Tạm dừng';
  }

  // ---------- Rendering ----------
  /** The side whose knowledge is shown: the only human while a game against the computer is on, else null (show all). */
  function infoViewer() {
    if (gameResult()) return null;
    const humans = ['r', 'b'].filter((side) => !isBot(side));
    return humans.length === 1 ? humans[0] : null;
  }

  function render() {
    const s = displayState();
    const result = gameResult();
    layer.innerHTML = '';
    const showHint = $('hint').checked;
    const checkSq = (!result || reviewing()) && J.isInCheck(s) ? J.kingSquare(s.board, s.turn) : -1;
    const wasHidden = (i) => !reviewing() && revealedState && current().board[i] && current().board[i].hidden;
    const evalViewer = infoViewer();
    const evalInfo = $('showEval').checked && Bots.lib.eval ? Bots.lib.eval.explain(evalViewer ? J.viewFor(s, evalViewer) : s, J, 'r') : null;
    const evalValues = new Map(evalInfo ? evalInfo.pieces.map((x) => [x.square, x.value]) : []);
    renderEval(evalInfo);
    $('boardWrap').classList.toggle('flipped', flipped());

    if (s.lastMove) {
      for (const sq of [s.lastMove.from, s.lastMove.to]) {
        const m = document.createElement('div');
        m.className = 'mark';
        place(m, sq);
        layer.appendChild(m);
      }
    }

    s.board.forEach((p, i) => {
      if (!p) return;
      const el = document.createElement('div');
      el.className = `piece ${p.side}${p.hidden ? ' hidden' : ''}`;
      if (i === selected) el.classList.add('selected');
      if (i === checkSq) el.classList.add('in-check');
      if (s.lastMove && s.lastMove.to === i && s.lastMove.revealed && (!revealedState || reviewing())) el.classList.add('reveal');
      if (wasHidden(i)) el.classList.add('shown', 'reveal');
      el.textContent = p.hidden ? (showHint ? J.NAMES_VI[p.role] : '') : J.CHARS[p.side][p.type];
      el.title = p.hidden ? `Quân úp (đi như ${J.NAMES_VI[p.role]})`
        : J.NAMES_VI[p.type] + (wasHidden(i) ? ' (lật sau khi hết ván)' : '');
      if (evalInfo && p.type !== 'K') {
        const v = evalValues.get(i);
        if (v != null) {
          const tag = document.createElement('span');
          tag.className = 'val' + (v < 0 ? ' neg' : '');
          tag.textContent = Number.isInteger(v) ? v : v.toFixed(1);
          el.appendChild(tag);
        }
      }
      place(el, i);
      el.addEventListener('click', () => onSquare(i));
      layer.appendChild(el);
    });

    if (selected >= 0) {
      for (const m of J.getLegalMovesFrom(s, selected)) {
        const d = document.createElement('div');
        d.className = 'dot' + (s.board[m.to] ? ' capture' : '');
        place(d, m.to);
        d.addEventListener('click', (e) => { e.stopPropagation(); doMove(m); });
        layer.appendChild(d);
      }
      // moves forbidden by the repetition rules (must deviate): show a ✕, click it for the reason
      if (!result && J.forbiddenMoves) {
        for (const f of J.forbiddenMoves(s).filter((x) => x.from === selected)) {
          const d = document.createElement('div');
          d.className = 'dot forbidden';
          d.textContent = '✕';
          d.title = 'Nước bị cấm (luật lặp nước)';
          place(d, f.to);
          d.addEventListener('click', (e) => {
            e.stopPropagation();
            toast(`Không được đi: nước này lặp thế cờ lần thứ ${s.rules.repetitionCount} trong khi ${SIDE_VI[s.turn]} đang ${VIOLATION_VI[f.violation] || 'phạm luật lặp'}. Luật Trung Quốc buộc phải đổi nước.`);
          });
          layer.appendChild(d);
        }
      }
    }
    renderPanel(s, result, checkSq >= 0);
    renderClocks();
  }

  const PHASE_VI = { opening: 'Khai cuộc', middlegame: 'Trung cuộc', endgame: 'Tàn cuộc' };
  function renderEval(info) {
    const box = $('evalBox');
    box.hidden = !info;
    if (!info) return;
    const f = (x) => (x > 0 ? '+' : '') + x.toFixed(2);
    // bar: Red's share as a logistic function of the score
    const pct = info.terminal ? (info.score > 0 ? 100 : info.score < 0 ? 0 : 50) : 100 / (1 + Math.exp(-info.score / 4));
    const lead = info.score > 0.05 ? 'Đỏ hơn' : info.score < -0.05 ? 'Đen hơn' : 'Cân bằng';
    box.innerHTML = `<div><span class="big">${f(info.score)}</span> <span class="muted">(${lead}, góc nhìn Đỏ) · ${PHASE_VI[info.phase]}</span></div>`
      + `<div class="eval-bar"><div style="width:${pct}%"></div></div>`
      + (info.terminal ? '' : `<div class="muted">Quân ${f(info.material)} · Cơ động ${f(info.mobility)} · Chiếu ${f(info.check)}</div>`);
  }

  function renderPanel(s, result, inCheck) {
    const st = $('status');
    if (result && result.imported) {
      st.className = 'status over';
      st.textContent = 'Xem lại ván (mở từ biên bản)';
    } else if (result) {
      st.className = 'status over';
      const loser = result.winner && SIDE_VI[J.opp(result.winner)];
      const reason = result.reason === 'resign' ? `${loser} chịu thua`
        : VIOLATION_VI[result.reason] ? `${loser} ${VIOLATION_VI[result.reason]}${result.detail === 'no-other-move' ? ', không còn nước nào khác' : ''} – luật lặp nước`
          : REASON_VI[result.reason] || result.reason;
      st.textContent = result.winner
        ? `${SIDE_VI[result.winner]} thắng (${reason})`
        : `Hoà (${REASON_VI[result.reason]})`;
    } else {
      st.className = `status ${s.turn}${botThinking ? ' thinking' : ''}`;
      st.textContent = `Lượt ${SIDE_VI[s.turn]}${inCheck ? ' – đang bị chiếu!' : ''}`
        + `${botThinking ? ` (${playerName(s.turn)} đang nghĩ…)` : ''}${paused ? ' – đang tạm dừng' : ''}`;
    }

    // Hidden information: playing against the computer, the human only knows what they captured themselves – a hidden
    // piece the bot captured stays unknown ("quân úp"), and the human's own pool is only what they can deduce. Two
    // humans share the screen, and after the game everything is shown.
    const viewer = infoViewer();
    const ORDER = ['R', 'C', 'H', 'A', 'E', 'P'];
    const capText = (capturer) => {
      const list = s.captured[capturer];
      if (!list.length) return '–';
      const parts = [];
      const hideTypes = viewer && capturer !== viewer;
      if (hideTypes) {
        const n = list.filter((c) => c.wasHidden).length;
        if (n) parts.push(`${n} quân úp`);
      }
      for (const t of ORDER) {
        for (const hidden of [true, false]) {
          if (hidden && hideTypes) continue;
          const n = list.filter((c) => c.type === t && !!c.wasHidden === hidden).length;
          if (n) parts.push(`${n > 1 ? `${n} ` : ''}${J.NAMES_VI[t]} ${hidden ? 'úp' : 'ngửa'}`);
        }
      }
      return parts.join(', ');
    };
    $('capR').textContent = capText('r');
    $('capB').textContent = capText('b');

    const poolText = (side) => {
      const own = viewer === side;
      const pool = own ? J.viewFor(s, side).pools[side] : s.pools[side];
      const txt = Object.entries(pool).filter(([, n]) => n > 0).map(([t, n]) => `${J.NAMES_VI[t]}×${n}`).join(', ') || '–';
      const lost = own ? s.captured[J.opp(side)].filter((c) => c.wasHidden).length : 0;
      return lost ? `${txt} (trong đó ${lost} quân úp đã bị ăn, chưa rõ là quân gì)` : txt;
    };
    $('poolR').textContent = poolText('r');
    $('poolB').textContent = poolText('b');

    const log = $('log');
    log.innerHTML = '';
    const shown = result ? (reviewing() ? reviewIdx : history.length - 1) : -1;
    log.classList.toggle('reviewing', !!result);
    let curLi = null;
    history.slice(1).forEach((h, k) => {
      const m = h.lastMove;
      const info = botInfos[k + 1];
      const li = document.createElement('li');
      li.className = m.side;
      // what the bot took is unknown to the human while the game is on
      li.textContent = L.moveText(h, m.captured && m.captured.wasHidden && viewer && m.side !== viewer);
      if (info) {
        const span = document.createElement('span');
        span.className = 'info';
        span.textContent = L.infoText(info);
        li.appendChild(span);
      }
      if (k + 1 === shown) { li.classList.add('cur'); curLi = li; }
      if (result) li.addEventListener('click', () => setReview(k + 1));
      log.appendChild(li);
    });
    if (curLi && reviewing()) {
      const top = curLi.offsetTop - log.offsetTop;      // keep the shown move visible, without scrolling the page
      if (top < log.scrollTop || top > log.scrollTop + log.clientHeight - curLi.offsetHeight) log.scrollTop = top - log.clientHeight / 2;
    } else log.scrollTop = log.scrollHeight;
    $('seed').textContent = history[0].seed;
    const noHuman = !actingSide();
    $('offerDraw').disabled = !!result || !!pendingConfirm || botThinking || noHuman;
    $('resign').disabled = !!result || !!pendingConfirm || noHuman;
    const anyHidden = current().board.some((p) => p && p.hidden);
    // a log opened without a matching seed: the identities of the pieces still hidden are not the real ones
    $('revealAll').hidden = !result || !anyHidden || !!revealedState || reviewing() || (imported && !imported.exact);
    $('copyLog').disabled = history.length < 2;
    renderReview(result);
    $('confirmBar').hidden = !pendingConfirm;
    if (pendingConfirm) {
      $('confirmText').textContent = pendingConfirm.text;
      $('confirmYes').textContent = pendingConfirm.yes;
      $('confirmNo').textContent = pendingConfirm.no;
    }
    $('toast').hidden = !toastText;
    $('toast').textContent = toastText;
  }

  // ---------- Game review: step through the moves once the game is over ----------
  function renderReview(result) {
    $('reviewBar').hidden = !result;
    if (!result) return;
    const n = history.length - 1, i = reviewing() ? reviewIdx : n;
    $('revLabel').textContent = i === 0 ? `Đầu ván (${n} nước)` : `Nước ${i}/${n}`;
    $('revFirst').disabled = $('revPrev').disabled = i === 0;
    $('revNext').disabled = $('revLast').disabled = i === n;
    $('revAuto').textContent = autoPlay ? '❚❚' : '▷';
    $('revAuto').classList.toggle('playing', autoPlay);
    $('revAuto').disabled = n === 0;
  }

  /** Review autoplay: (re)arm the timer for the next move; stops at the last move. */
  function scheduleAuto() {
    clearTimeout(autoTimer);
    autoTimer = null;
    if (!autoPlay || !gameResult()) { autoPlay = false; return; }
    const i = reviewing() ? reviewIdx : history.length - 1;
    if (i >= history.length - 1) { autoPlay = false; return; }
    autoTimer = setTimeout(() => { autoTimer = null; reviewStep(1); }, AUTO_STEP_MS);
  }
  function stopAuto() { autoPlay = false; clearTimeout(autoTimer); autoTimer = null; }
  function toggleAuto() {
    if (!gameResult() || history.length < 2) return;
    if (autoPlay) stopAuto();
    else {
      autoPlay = true;
      if (!reviewing()) { reviewIdx = 0; revealedState = null; }     // at the end: play again from the start
      scheduleAuto();
    }
    render();
  }

  function setReview(i) {
    if (!gameResult()) return;
    const n = history.length - 1;
    i = Math.max(0, Math.min(n, i));
    reviewIdx = i === n ? null : i;
    selected = -1;
    scheduleAuto();       // a manual step keeps playing (if on) from the new position
    render();
  }
  const reviewStep = (d) => setReview((reviewing() ? reviewIdx : history.length - 1) + d);

  async function copyLog() {
    if (history.length < 2) return;
    // during a game against the computer: only what the human knows (the bot's hidden captures stay "quân úp")
    const text = L.formatGame(history, botInfos, infoViewer());
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      // no clipboard API (file://, old browsers): select a temporary textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* ignore */ }
      ta.remove();
    }
    toast('Đã sao chép biên bản (kèm Seed).');
  }

  function openImport(show) {
    $('importBox').hidden = !show;
    $('importError').hidden = true;
    if (show) $('importText').focus();
  }

  function importLog() {
    endEngineGame();
    let r;
    try {
      r = L.replay($('importText').value);
    } catch (err) {
      $('importError').textContent = err.message;
      $('importError').hidden = false;
      return;
    }
    cancelBot();
    clock.stop();
    clock = new ChessClock({ initialMs: 0, incrementMs: 0, onTick: renderClocks, onTimeout: () => {} });
    history = r.states;
    botInfos = r.infos;
    clockSnaps = [];
    const last = current();
    endResult = last.result ? null : { imported: true };
    imported = { exact: r.exact, unknown: r.unknown };
    paused = false;
    revealedState = null;
    pendingConfirm = null;
    selected = -1;
    reviewIdx = 0;
    autoPlay = true;      // an opened log plays by itself; ⏸ to look closer
    scheduleAuto();
    openImport(false);
    $('importNote').textContent = r.exact ? `Đã mở ván ${history.length - 1} nước (khớp Seed ${r.seed}).`
      : `Đã mở ván ${history.length - 1} nước. ${r.seed == null ? 'Không có Seed' : `Seed ${r.seed} không khớp`}: quân úp đọc theo biên bản`
        + `${r.unknown ? `, ${r.unknown} quân úp bị ăn không rõ là quân gì (đoán)` : ''}; quân còn úp trên bàn không lật được.`;
    $('importNote').hidden = false;
    render();
  }

  // ---------- End of game: resign / offer draw / reveal pieces ----------
  let toastText = '';
  let toastTimer = null;
  function toast(text) {
    toastText = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastText = ''; render(); }, 4000);
    render();
  }

  function endGame(result) {
    if (gameResult()) return;
    endResult = result;
    paused = false;
    pendingConfirm = null;
    selected = -1;
    clock.stop();
    endEngineGame();
    render();
  }

  // Acting side: 2 humans -> side to move; 1 human -> that human; bot vs bot -> null.
  function actingSide() {
    const humans = ['r', 'b'].filter((side) => !isBot(side));
    if (humans.length === 2) return current().turn;
    return humans[0] || null;
  }

  function askConfirm(text, yes, no, onYes) {
    pendingConfirm = { text, yes, no, onYes };
    selected = -1;
    render();
  }

  function resign() {
    if (gameResult()) return;
    const side = actingSide();
    askConfirm(`${SIDE_VI[side]} chắc chắn chịu thua?`, 'Chịu thua', 'Huỷ',
      () => endGame({ winner: J.opp(side), reason: 'resign' }));
  }

  async function offerDraw() {
    if (gameResult()) return;
    const side = actingSide();
    if (!side) return;
    const other = J.opp(side);
    if (!isBot(other)) {
      askConfirm(`${SIDE_VI[side]} cầu hoà. ${SIDE_VI[other]} có đồng ý không?`, 'Đồng ý hoà', 'Từ chối',
        () => endGame({ winner: null, reason: 'agreement' }));
      return;
    }
    const bot = player(other);
    let accept = false;
    try {
      accept = await bot.acceptDraw(J.viewFor(current(), other), J, botContext(other));
    } catch (err) { console.error('Bot error:', err); }
    if (accept) endGame({ winner: null, reason: 'agreement' });
    else { toast(`${bot.name} từ chối hoà.`); render(); }
  }

  function revealAll() {
    if (!gameResult()) return;
    stopAuto();
    reviewIdx = null;
    revealedState = J.revealAll(current());
    render();
  }

  // ---------- Players / bots ----------
  const playerSpec = (side) => $(side === 'r' ? 'playerR' : 'playerB').value;
  const isBot = (side) => playerSpec(side) !== 'human';
  const playerCache = new Map();
  /** Resolved bot whose chooseMove/acceptDraw run in the worker when possible. */
  function player(side) {
    const spec = playerSpec(side);
    if (!playerCache.has(spec)) {
      const local = Bots.resolve(spec);
      const viaWorker = (type, fallback) => (state, J2, ctx) => (botHost
        ? botHost.run(type, spec, state, ctx, () => fallback(state, J2, ctx))
        : fallback(state, J2, ctx));
      playerCache.set(spec, {
        ...local,
        chooseMove: viaWorker('move', local.chooseMove),
        acceptDraw: viaWorker('draw', local.acceptDraw),
      });
    }
    return playerCache.get(spec);
  }
  const playerName = (side) => (isBot(side) ? player(side).name : 'Người');
  /** Side shown at the bottom: the only human if there is exactly one, otherwise Red. */
  function bottomSide() {
    const humans = ['r', 'b'].filter((side) => !isBot(side));
    return humans.length === 1 ? humans[0] : 'r';
  }

  function botContext(side) {
    const clk = clock.enabled
      ? { myTimeMs: clock.remaining[side], oppTimeMs: clock.remaining[J.opp(side)], incrementMs: clock.incrementMs }
      : null;
    const budget = Bots.suggestBudget(clk, 4000);
    const t = performance.now();
    return {
      side, ply: current().ply, random: Math.random, now: () => performance.now(),
      timeBudgetMs: budget, deadline: t + budget, clock: clk,
      history: history.slice(1).map((h) => ({ from: h.lastMove.from, to: h.lastMove.to })),
      // the engine bot: earlier boards of the current chain (no capture / reveal since), oldest first – repetitions
      boards: playerSpec(side) === ENGINE_ID ? chainBoards() : undefined,
    };
  }

  // ---------- Local engine (engine-coup, a Rust program the user runs on this computer) ----------
  // When http://127.0.0.1:5000/health answers at page load, "Bot Engine" is added to the bot lists; its moves come
  // from POST /move. A failed request is retried 3 times; a timeout or 3 failed retries → popup, then the game goes
  // on with the default bot (DEFAULT_BOT, "Bot tính sâu").
  const ENGINE_URL = 'http://127.0.0.1:5000';
  const ENGINE_ID = 'engine';
  const ENGINE_MAX_MS = 10000;
  const ENGINE_RETRIES = 3;
  let engineAbort = null;           // AbortController of the request in flight
  // the engine keeps its table ("bảng nhớ") for the whole game under this id; POST /end frees it when the game ends
  let engineGameId = null;
  function engineGame() {
    if (!engineGameId) engineGameId = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return engineGameId;
  }
  function endEngineGame() {
    if (!engineGameId) return;
    const body = JSON.stringify({ gameId: engineGameId });
    engineGameId = null;
    fetch(`${ENGINE_URL}/end`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  }
  const encodeBoard = (st) => st.board.map((p) => (!p ? '.' : p.hidden ? (p.side === 'r' ? 'X' : 'x')
    : (p.side === 'r' ? p.type : p.type.toLowerCase()))).join('');
  function chainBoards() {
    const out = [];
    for (let i = history.length - 1; i > 0; i--) {
      const m = history[i].lastMove;
      if (m.captured || m.wasHidden) break;
      out.unshift(encodeBoard(history[i - 1]));
    }
    return out;
  }
  const engineError = (msg) => Object.assign(new Error(msg), { engineFailed: true });
  const cancelledError = () => Object.assign(new Error('cancelled'), { cancelled: true });

  async function engineChooseMove(state, J2, ctx) {
    // with a clock: a share of the remaining time (never more than 10 s); untimed: 10 s
    const timeMs = Math.round(Math.min(ENGINE_MAX_MS, Bots.suggestBudget(ctx.clock, ENGINE_MAX_MS)));
    const body = JSON.stringify({ board: encodeBoard(state), turn: state.turn, pools: state.pools,
      quiet: state.quietPlies || 0, history: ctx.boards || [], timeMs, gameId: engineGame() });
    let lastErr = '';
    for (let attempt = 0; attempt <= ENGINE_RETRIES; attempt++) {
      const ctrl = new AbortController();
      engineAbort = ctrl;
      const timer = setTimeout(() => ctrl.abort('timeout'), timeMs + 5000);
      try {
        const res = await fetch(`${ENGINE_URL}/move`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.move) {
          return { move: { from: data.move.from, to: data.move.to }, info: { score: Math.round(data.score * 100) / 100, depth: data.depth, nodes: data.nodes } };
        }
        lastErr = data.error || `HTTP ${res.status}`;
      } catch (err) {
        if (ctrl.signal.aborted && ctrl.signal.reason === 'cancel') throw cancelledError();
        if (ctrl.signal.aborted) throw engineError('Engine không trả lời kịp (quá thời gian chờ).');
        lastErr = err instanceof TypeError ? `không kết nối được tới ${ENGINE_URL}` : (err && err.message) || String(err);
      } finally {
        clearTimeout(timer);
        if (engineAbort === ctrl) engineAbort = null;
      }
    }
    throw engineError(`Engine vẫn báo lỗi sau ${ENGINE_RETRIES} lần thử lại (${lastErr}).`);
  }

  async function detectEngine() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(`${ENGINE_URL}/health`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok || !(await res.json()).ok) return false;
    } catch (e) { return false; }
    const level4 = Bots.resolve('level-4');
    Bots.register({
      id: ENGINE_ID, name: 'Bot Engine (máy local)',
      description: 'Nước đi do engine Rust chạy trên máy này tính (engine-coup, cổng 5000), tối đa khoảng 10 giây mỗi nước.',
      chooseMove: engineChooseMove,
      acceptDraw: (st, J2, c) => level4.acceptDraw(st, J2, c),
    });
    return true;
  }

  /** The engine failed: pause the game, tell the user; OK → the default bot takes over that side. */
  function engineFailed(side, message) {
    paused = true;
    clock.pause();
    $('enginePopupText').textContent = `${message} Bấm OK để chuyển sang ${Bots.get(DEFAULT_BOT).name} và chơi tiếp.`;
    $('enginePopup').hidden = false;
    $('enginePopupOk').onclick = () => {
      $('enginePopup').hidden = true;
      if (settings.mode === 'computer') { settings.computerBot = DEFAULT_BOT; $('computerBot').value = DEFAULT_BOT; saveSettings(); }
      for (const sd of ['r', 'b']) if (playerSpec(sd) === ENGINE_ID) $(sd === 'r' ? 'playerR' : 'playerB').value = DEFAULT_BOT;
      paused = false;
      clock.resume();
      onPlayersChange();
    };
    render();
  }

  // ---------- Interaction ----------
  const humanCanMove = () => !botThinking && !paused && !pendingConfirm && !isBot(current().turn);

  function onSquare(i) {
    const s = current();
    if (gameResult() || !humanCanMove()) return;
    const p = s.board[i];
    if (selected >= 0) {
      const m = J.getLegalMovesFrom(s, selected).find((mv) => mv.to === i);
      if (m) return doMove(m);
    }
    selected = p && p.side === s.turn && i !== selected ? i : -1;
    render();
  }

  /** The position just repeated: if a side is violating the rules, warn before it gets penalised. */
  function warnRepetition(state) {
    if (state.result) { toastText = ''; return; }
    if (!J.repetitionStatus) return;
    const st = J.repetitionStatus(state);
    if (!st) return;
    const left = state.rules.repetitionCount - st.count;
    const loser = st.result.winner && J.opp(st.result.winner);
    if (loser) {
      toast(left > 0
        ? `Cảnh báo: ${SIDE_VI[loser]} đang ${VIOLATION_VI[st.violators[loser]]}. Đến lần lặp thứ ${state.rules.repetitionCount}, ${SIDE_VI[loser]} sẽ bị buộc đổi nước.`
        : `${SIDE_VI[loser]} đang ${VIOLATION_VI[st.violators[loser]]}: không được lặp tiếp, phải đổi nước.`);
    } else {
      toast(`Thế cờ lặp lại (lần ${st.count}). Lặp thêm ${left} lần nữa sẽ xử hoà.`);
    }
  }

  function doMove(m, info = null) {
    if (gameResult()) return;
    const mover = current().turn;
    const next = J.makeMove(current(), m);
    clock.press(mover);            // add increment for the side that moved, start the other side's clock
    history.push(next);
    botInfos[history.length - 1] = info;
    clockSnaps.push(clock.snapshot());
    if (next.result) { clock.stop(); endEngineGame(); }
    selected = -1;
    warnRepetition(next);
    render();
    maybeBotMove();
  }

  async function maybeBotMove() {
    const s = current();
    const side = s.turn;
    if (!isBot(side) || gameResult() || botThinking || pendingConfirm) return;
    while (paused) await sleep(200);
    if (current() !== s || !isBot(side) || botThinking) return;
    const my = ++thinkId;
    botThinking = true;
    render();
    const bot = player(side);
    thinkingSpec = bot.id;
    const t0 = performance.now();
    try {
      // the bot only gets what its side knows (J.viewFor): not the identity of its hidden pieces the human captured
      const { move, info } = await bot.chooseMove(J.viewFor(s, side), J, botContext(side));
      const elapsed = performance.now() - t0;
      await sleep(Math.max(0, MIN_BOT_DELAY_MS - elapsed));
      while (paused && my === thinkId) await sleep(200);
      if (my !== thinkId) return;   // cancelled meanwhile (new game, player change…)
      botThinking = false;
      if (current() !== s || gameResult() || !isBot(side)) { render(); return; }
      if (!move || !J.getLegalMovesFrom(s, move.from).some((x) => x.to === move.to)) {
        endGame({ winner: J.opp(side), reason: 'illegal-move' });
        toast(`${bot.name} đi nước không hợp lệ: ${JSON.stringify(move)}`);
        return;
      }
      doMove(move, { ...info, timeMs: Math.round(elapsed) });
    } catch (err) {
      if (my !== thinkId || (err && err.cancelled)) return;
      botThinking = false;
      if (err && err.engineFailed) { engineFailed(side, err.message); return; }
      console.error('Bot error:', err);
      endGame({ winner: J.opp(side), reason: 'bot-error' });
      toast(`${bot.name} bị lỗi: ${err.message}`);
    }
  }

  /** Abandon the bot's current computation (the worker is stopped, so it does not keep the CPU busy). */
  function cancelBot() {
    if (!botThinking) return;
    thinkId++;
    botThinking = false;
    if (engineAbort) engineAbort.abort('cancel');
    if (botHost) botHost.cancel();
  }

  function newGame() {
    cancelBot();
    endEngineGame();
    applyMode(true);
    createClock();
    history = [newState()];
    $('firstNote').hidden = true;
    botInfos = [null];
    clockSnaps = [clock.snapshot()];
    endResult = null;
    paused = false;
    revealedState = null;
    reviewIdx = null;
    stopAuto();
    imported = null;
    $('importNote').hidden = true;
    pendingConfirm = null;
    selected = -1;
    render();
    maybeBotMove();
  }

  function togglePause() {
    if (!paused && gameResult()) return;
    paused = !paused;
    if (paused) clock.pause(); else clock.resume();
    selected = -1;
    render();
  }

  function onTimeControlChange() {
    $('customTime').hidden = $('timeControl').value !== 'custom';
    if (history.length <= 1 && !gameResult()) {
      // no move played yet: apply immediately
      createClock();
      clockSnaps = [clock.snapshot()];
      render();
    } else {
      $('tcNote').hidden = false;
    }
  }

  // ---------- Init ----------
  for (const id of ['playerR', 'playerB']) {
    for (const bot of Bots.list().filter((b) => !b.hidden)) {
      const o = document.createElement('option');
      o.value = bot.id;
      o.textContent = bot.name;
      o.title = bot.description || '';
      $(id).appendChild(o);
    }
  }
  // ---------- Game mode: play vs computer / two players / custom ----------
  const SETTINGS_KEY = 'cotuong-up.settings';
  // firstMove: 'normal' | 'back' ("đi tiên nước dưới": the first move of the game may not open a hidden Pawn)
  // default bot of "Đấu với máy" (user, 2026-12-07: level-4-book, named "Bot tính sâu" since 2026-12-08; before: level-4 "Bot Cải tiến 1")
  const DEFAULT_BOT = Bots.get('level-4-book') ? 'level-4-book' : 'level-4';
  const settings = { mode: 'computer', humanSide: 'r', firstMove: 'normal', computerBot: DEFAULT_BOT };
  try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}); } catch (e) { /* no storage */ }
  const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } };
  function newState() { return J.createGame({ rules: { firstMoveBack: settings.firstMove === 'back' } }); }
  $('firstMove').value = settings.firstMove === 'back' ? 'back' : 'normal';
  $('firstMove').addEventListener('change', () => {
    settings.firstMove = $('firstMove').value;
    saveSettings();
    if (history.length <= 1 && !gameResult()) { cancelBot(); history = [newState()]; render(); maybeBotMove(); }   // nothing played yet
    else $('firstNote').hidden = false;
  });
  // "Đấu với máy": pick one of these bots (all with the step-15 CPU budget; other bots: "Tuỳ chỉnh" tab)
  const COMPUTER_BOTS = ['level-4-v16', 'level-4-full', 'level-4-book', 'level-4-test'].filter((id) => Bots.get(id));
  if (!COMPUTER_BOTS.length) COMPUTER_BOTS.push('search');
  const wantEngine = settings.computerBot === ENGINE_ID;   // the engine is only known after detectEngine()
  if (!COMPUTER_BOTS.includes(settings.computerBot)) settings.computerBot = COMPUTER_BOTS.includes(DEFAULT_BOT) ? DEFAULT_BOT : COMPUTER_BOTS[0];
  const computerBot = () => settings.computerBot;
  for (const id of COMPUTER_BOTS) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = Bots.get(id).name;
    $('computerBot').appendChild(o);
  }
  $('computerBot').value = settings.computerBot;
  if (!['computer', 'two', 'custom'].includes(settings.mode) || (settings.mode === 'computer' && !Bots.get(computerBot()))) settings.mode = 'two';
  $('humanSide').value = settings.humanSide;
  let gameHumanSide = null;   // the human's side in the current vs-computer game ('random' resolved per game)

  const gameStarted = () => history.length > 1 || !!gameResult();

  /** Player selects that the chosen mode asks for (custom: whatever is selected). */
  function wantedPlayers(humanSide) {
    if (settings.mode === 'two') return { r: 'human', b: 'human' };
    if (settings.mode === 'computer') return humanSide === 'r' ? { r: 'human', b: computerBot() } : { r: computerBot(), b: 'human' };
    return { r: $('playerR').value, b: $('playerB').value };
  }

  /**
   * Puts the mode's players into the Red/Black selects. Before the first move (or when `atNewGame`) everything
   * applies right away; mid-game, switching sides/mode waits for "Ván mới".
   */
  function applyMode(atNewGame = false) {
    for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.mode === settings.mode);
    $('modeComputer').hidden = settings.mode !== 'computer';
    $('modeCustom').hidden = settings.mode !== 'custom';
    const bot = Bots.get(computerBot());
    $('levelDesc').textContent = bot ? bot.description : '';
    if (settings.mode === 'custom') { $('modeNote').hidden = true; return; }

    const now = atNewGame || !gameStarted();
    let side = gameHumanSide || 'r';
    if (now) side = gameHumanSide = settings.humanSide === 'random' ? (Math.random() < 0.5 ? 'r' : 'b') : settings.humanSide;
    else if (settings.humanSide !== 'random') side = settings.humanSide;
    const want = wantedPlayers(side);
    const cur = { r: $('playerR').value, b: $('playerB').value };
    // same seats can be (re)applied mid-game; "random" keeps the current side until "Ván mới"
    // (a different computer bot mid-game waits for "Ván mới" too)
    const sameSeats = ['r', 'b'].every((s) => (want[s] === 'human') === (cur[s] === 'human')
      && (settings.mode !== 'computer' || want[s] === 'human' || cur[s] === 'human' || want[s] === cur[s] || !COMPUTER_BOTS.includes(cur[s])));
    if (now || sameSeats) {
      if (want.r !== cur.r || want.b !== cur.b) {
        cancelBot();
        $('playerR').value = want.r;
        $('playerB').value = want.b;
      }
      $('modeNote').hidden = true;
    } else {
      $('modeNote').hidden = false;
    }
  }

  function onModeChange() {
    saveSettings();
    applyMode();
    onPlayersChange();
  }
  for (const b of document.querySelectorAll('.tab')) {
    // switching to "Tuỳ chỉnh" keeps the current players in the Red/Black selects as a starting point
    b.addEventListener('click', () => {
      settings.mode = b.dataset.mode;
      onModeChange();
    });
  }
  $('humanSide').addEventListener('change', () => { settings.humanSide = $('humanSide').value; onModeChange(); });
  $('computerBot').addEventListener('change', () => { settings.computerBot = $('computerBot').value; onModeChange(); });

  function onPlayersChange() {
    const descs = ['r', 'b'].filter(isBot).map((side) => `${SIDE_VI[side]}: ${player(side).def.description}`);
    $('botDesc').hidden = !descs.length;
    $('botDesc').textContent = descs.join(' — ');
    // a different player may now be on move: abandon a computation started for the previous one
    if (botThinking && isBot(current().turn) && player(current().turn).id !== thinkingSpec) cancelBot();
    if (botThinking && !isBot(current().turn)) cancelBot();
    selected = -1;
    render();
    maybeBotMove();
  }
  $('newGame').addEventListener('click', newGame);
  $('pause').addEventListener('click', togglePause);
  $('resign').addEventListener('click', resign);
  $('offerDraw').addEventListener('click', offerDraw);
  $('revealAll').addEventListener('click', revealAll);
  $('revFirst').addEventListener('click', () => setReview(0));
  $('revPrev').addEventListener('click', () => reviewStep(-1));
  $('revNext').addEventListener('click', () => reviewStep(1));
  $('revLast').addEventListener('click', () => setReview(Infinity));
  $('revAuto').addEventListener('click', toggleAuto);
  $('copyLog').addEventListener('click', copyLog);
  $('openLog').addEventListener('click', () => openImport($('importBox').hidden));
  $('importGo').addEventListener('click', importLog);
  $('importCancel').addEventListener('click', () => openImport(false));
  $('confirmYes').addEventListener('click', () => { const c = pendingConfirm; pendingConfirm = null; if (c) c.onYes(); render(); });
  $('confirmNo').addEventListener('click', () => { pendingConfirm = null; render(); maybeBotMove(); });
  $('hint').addEventListener('change', render);
  $('showEval').addEventListener('change', render);
  $('timeControl').addEventListener('change', onTimeControlChange);
  $('customMin').addEventListener('change', onTimeControlChange);
  $('customInc').addEventListener('change', onTimeControlChange);
  $('playerR').addEventListener('change', onPlayersChange);
  $('playerB').addEventListener('change', onPlayersChange);
  document.addEventListener('keydown', (e) => {
    if (e.key === ' ' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      if (gameResult()) { e.preventDefault(); toggleAuto(); }                     // review: autoplay on/off
      else if (e.target === document.body) { e.preventDefault(); togglePause(); }
    }
    // review keys once the game is over (not while typing in a field)
    if (gameResult() && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      const act = { ArrowLeft: () => reviewStep(-1), ArrowRight: () => reviewStep(1), Home: () => setReview(0), End: () => setReview(Infinity) }[e.key];
      if (act) { e.preventDefault(); act(); }
    }
  });

  // Small API for tests / future features (open a position, review a game): load any state as the current position
  window.CotuongUI = {
    load(state) {
      newGame();
      cancelBot();
      history = [state];
      botInfos = [null];
      render();
      maybeBotMove();
    },
    current: () => current(),
    openLog(text) { $('importText').value = text; importLog(); },
    review: (i) => setReview(i),
    play(move) { doMove(move); },
  };

  drawGrid();
  newGame();
  // local engine (engine-coup on port 5000): offered only if it answers now
  detectEngine().then((ok) => {
    if (!ok) return;
    COMPUTER_BOTS.push(ENGINE_ID);
    const bot = Bots.get(ENGINE_ID);
    for (const id of ['computerBot', 'playerR', 'playerB']) {
      const o = document.createElement('option');
      o.value = ENGINE_ID; o.textContent = bot.name; o.title = bot.description;
      $(id).appendChild(o);
    }
    if (wantEngine) {
      settings.computerBot = ENGINE_ID;
      $('computerBot').value = ENGINE_ID;
      if (!gameStarted()) onModeChange(); else $('modeNote').hidden = false;
    }
  });
})();
