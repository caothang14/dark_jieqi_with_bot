/*
 * Difficulty levels for the "Đấu với máy" (play vs computer) mode. All are variants of the search bot:
 *
 *   1 Dễ       depth 1, often picks a weaker move (randomness 1.5 ≈ up to 1.5 Pawns worse)
 *   2 Vừa      depth 2, occasionally picks a slightly weaker move (randomness 0.4)
 *   3 Khó      full search, at most 0.5 s/move
 *   4 Rất khó  full search with the step-15 CPU budget (= `search` + ECO_PARAMS: maxNodes 1.2M, predictStop,
 *              easyMargin 3) – plays "Đấu với máy"; usually 0.2–1.5 s/move instead of the full 3–4 s
 *
 * Names/descriptions are shown in the UI, so they are in Vietnamese.
 * Ordering of the levels is checked in the arena (see README, "Difficulty levels").
 */
JieqiBots.module(function (root) {
  'use strict';
  const Bots = root.JieqiBots;

  const LEVELS = [
    { level: 1, levelName: 'Dễ', description: 'Chỉ nhìn trước 1 nước và hay đi nước chưa tốt. Hợp với người mới chơi.',
      params: { depth: 1, randomness: 1.5 } },
    { level: 2, levelName: 'Vừa', description: 'Nhìn trước 2 nước, thỉnh thoảng đi nước chưa tốt.',
      params: { depth: 2, randomness: 0.4 } },
    { level: 3, levelName: 'Khó', description: 'Tìm kiếm đầy đủ, nghĩ tối đa 0,5 giây mỗi nước.',
      params: { maxTimeMs: 500, phaseTime: { opening: 1, middlegame: 1, endgame: 1 } } },
    { level: 4, levelName: 'Rất khó', description: 'Bước 19: Xe/Pháo úp được quý hơn, quân úp bị đè/chắn bị chấm thấp, hạn chế đổi Mã/Pháo/Xe ngửa lấy quân úp, ưu tiên lật quân mới khi còn nhiều quân úp. Có giới hạn khối lượng tính mỗi nước để máy đỡ nóng.',
      params: { ...Bots.lib.search.ECO_PARAMS } },
  ];

  // level-4 = "Bot Cải tiến 1" – removed from the bot list by the user (2026-12-08), kept hidden as the base of the other
  // bots and as a reference (tests, arena)
  const NAMES = { 4: 'Bot Cải tiến 1' };
  for (const l of LEVELS) {
    Bots.variant('search', { id: `level-${l.level}`, name: NAMES[l.level] || `Máy (${l.levelName})`, ...l, hidden: l.level === 4 });
  }
  // The bots of "Đấu với máy" (user, 2026-12-08): Bot tham ăn, Bot cải tiến, Bot tính sâu (default). Their
  // characteristics are listed in CLAUDE.md "Bots of Đấu với máy" – keep that list up to date.
  // The other bots of "Đấu với máy" (user, 2026-11-30): same CPU budget as level-4, different rule sets
  Bots.variant('search', {
    id: 'level-4-v16', name: 'Bot tham ăn',
    description: 'Bản trước bước 19: chấm quân úp theo giá trị trung bình nên hay đổi quân úp, ham ăn quân úp của đối thủ.',
    // step 23 (user 2026-12-07): the fixes from the games of 2026-12-07 apply to every bot, Bot tham ăn included
    params: { ...Bots.lib.search.ECO_PARAMS, ...Bots.lib.search.STEP19_OFF, ...Bots.lib.search.STEP23_ON },
  });
  Bots.variant('search', {
    id: 'level-4-full', name: 'Bot cải tiến',   // was "Bot Cải tiến 2" (user 2026-12-08: final name later)
    description: 'Giữ quân úp kỹ (tránh để mất quân úp), chỉ vật pháo úp khi ăn không. Có giới hạn khối lượng tính mỗi nước để máy đỡ nóng.',
    params: { ...Bots.lib.search.ECO_PARAMS, cannonRaidRookRule: true, hiddenKeepBonus: 0.3 },
  });
  // step 21 (user, 2026-12-07): Bot cải tiến + the rules from the book "Bí quyết trở thành cao thủ cờ úp" – the default
  // bot of "Đấu với máy". Renamed "Bot tính sâu" (user 2026-12-08, was "Bot đọc từ sách") and it thinks longer in the
  // endgame (DEEP_ENDGAME).
  const DEEP_ENDGAME = { 'phaseTime.endgame': 2, 'nodeScale.endgame': 5 };
  // steps 24/25 (2026-12-08): king danger + piece-square tables – not proven in the arena (46.8% / 51.6%), so they
  // live in their own bot "Bot thử nghiệm" for the user to try (user 2026-12-08)
  const NEW_EVAL = { kingDanger: 0.3, kingDangerXray: 0.5, pst: 1 };
  Bots.variant('search', {
    id: 'level-4-book', name: 'Bot tính sâu',
    description: 'Bot mặc định. Như Bot cải tiến, thêm các luật từ sách "Bí quyết trở thành cao thủ cờ úp" (Tốt kẹt trong cung, Tượng theo đường đi, cấm quân úp mạnh, pháo đáy, chiết quân…) và nghĩ lâu hơn ở tàn cuộc.',
    params: { ...Bots.lib.search.ECO_PARAMS, ...Bots.lib.search.BOOK_PARAMS, cannonRaidRookRule: true, hiddenKeepBonus: 0.3, ...DEEP_ENDGAME },
  });
  Bots.variant('search', {
    id: 'level-4-test', name: 'Bot thử nghiệm',
    description: 'Thử nghiệm: như Bot tính sâu, thêm chấm điểm mức nguy hiểm quanh Tướng (quân địch nhắm vào cung) và chấm điểm theo vị trí đứng của Mã/Xe/Pháo/Tốt.',
    params: { ...Bots.lib.search.ECO_PARAMS, ...Bots.lib.search.BOOK_PARAMS, cannonRaidRookRule: true, hiddenKeepBonus: 0.3, ...DEEP_ENDGAME, ...NEW_EVAL },
  });
});
