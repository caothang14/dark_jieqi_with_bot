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

  // level-4 = "Bot Cải tiến 1", the default bot of "Đấu với máy"
  const NAMES = { 4: 'Bot Cải tiến 1' };
  for (const l of LEVELS) {
    Bots.variant('search', { id: `level-${l.level}`, name: NAMES[l.level] || `Máy (${l.levelName})`, ...l });
  }
  // The other bots of "Đấu với máy" (user, 2026-11-30): same CPU budget as level-4, different rule sets
  Bots.variant('search', {
    id: 'level-4-v16', name: 'Bot tham ăn',
    description: 'Bản trước bước 19: chấm quân úp theo giá trị trung bình nên hay đổi quân úp, ham ăn quân úp của đối thủ.',
    // step 23 (user 2026-12-07): the fixes from the games of 2026-12-07 apply to every bot, Bot tham ăn included
    params: { ...Bots.lib.search.ECO_PARAMS, ...Bots.lib.search.STEP19_OFF, ...Bots.lib.search.STEP23_ON },
  });
  Bots.variant('search', {
    id: 'level-4-full', name: 'Bot Cải tiến 2',
    description: 'Như Bot Cải tiến 1, thêm thưởng giữ quân úp và chỉ vật pháo úp sang mã úp khi đã ra nhiều Xe hơn – giữ quân úp kỹ hơn.',
    params: { ...Bots.lib.search.ECO_PARAMS, cannonRaidRookRule: true, hiddenKeepBonus: 0.3 },
  });
  // step 21 (user, 2026-12-07): Bot Cải tiến 2 (keep bonus + raid only with more Rooks) + the rules from the book
  // "Bí quyết trở thành cao thủ cờ úp" – the default bot of "Đấu với máy"
  Bots.variant('search', {
    id: 'level-4-book', name: 'Bot đọc từ sách',
    description: 'Bot mặc định. Như Bot Cải tiến 2 (giữ quân úp kỹ, chỉ vật pháo úp sang mã úp khi đã ra nhiều Xe hơn), thêm các luật từ sách "Bí quyết trở thành cao thủ cờ úp": Tốt kẹt trong cung bị chấm thấp, Tượng tính theo đường đi (chiếu tướng / soi tâm / méo), cấm được quân úp mạnh đáng giá hơn (nhất là cuối ván), pháo đáy, chiết quân, lỗ hổng sau khi vật pháo, đổi Pháo úp lấy quân úp khi đã ra đủ quân.',
    params: { ...Bots.lib.search.ECO_PARAMS, ...Bots.lib.search.BOOK_PARAMS, cannonRaidRookRule: true, hiddenKeepBonus: 0.3 },
  });
});
