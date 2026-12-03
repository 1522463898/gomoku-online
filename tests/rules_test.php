<?php
/**
 * 规则引擎单元测试（围棋 / 中国象棋）。
 *   php tests/rules_test.php
 */
require __DIR__ . '/../lib/bootstrap.php';

$PASS = 0;
$FAIL = 0;
$FAILED = [];

function chk($name, $cond, $extra = '')
{
    global $PASS, $FAIL, $FAILED;
    if ($cond) {
        $PASS++;
        echo "  \033[32m✓\033[0m {$name}\n";
    } else {
        $FAIL++;
        $FAILED[] = $name . '  ' . $extra;
        echo "  \033[31m✗\033[0m {$name}  {$extra}\n";
    }
}

function section($t)
{
    echo "\n\033[36m▌{$t}\033[0m\n";
}

/* ==================================================================
   围棋
   ================================================================== */
section('围棋：提子');

// 黑(0,1)(1,0)(2,1) 围住白(1,1)，黑(1,2) 收最后一口气
$cap = gmk_game_replay('go', 9, [
    [0, 1, 0], [1, 1, 1],
    [1, 0, 0], [-1, -1, 1],
    [2, 1, 0], [-1, -1, 1],
    [1, 2, 0],
]);
chk('白子被提掉', $cap['board'][1 * 9 + 1] === 0, '值=' . $cap['board'][1 * 9 + 1]);
chk('黑方提子数 +1', ($cap['extra']['cap'][0] ?? 0) === 1, json_encode($cap['extra']['cap'] ?? null));
chk('落子数正确', count($cap['moves']) === 7, count($cap['moves']));

section('围棋：禁止自杀');

$surround = gmk_game_replay('go', 9, [
    [0, 1, 0], [-1, -1, 1],
    [1, 0, 0], [-1, -1, 1],
    [2, 1, 0], [-1, -1, 1],
    [1, 2, 0], [-1, -1, 1],
]);
$r = gmk_game_apply('go', $surround, [1, 1], 1);
chk('自杀被拒绝', empty($r['ok']), $r['error'] ?? '');
chk('提示里说明是自杀', !empty($r['error']) && mb_strpos($r['error'], '自杀') !== false, $r['error'] ?? '');

// 能提掉对方时不算自杀
$snap = gmk_game_replay('go', 9, [
    [0, 1, 0], [1, 1, 1],
    [1, 0, 0], [-1, -1, 1],
    [2, 1, 0], [-1, -1, 1],
    [-1, -1, 0], [-1, -1, 1],
]);
$r = gmk_game_apply('go', $snap, [1, 2], 0);
chk('提掉对方时不算自杀', !empty($r['ok']), $r['error'] ?? '');

section('围棋：打劫');

// 标准劫形：黑(1,0)(0,1)(1,2)，白(2,0)(1,1)(3,1)(2,2)，黑下(2,1)提白(1,1)
$koCtx = gmk_game_replay('go', 9, [
    [1, 0, 0], [2, 0, 1],
    [0, 1, 0], [1, 1, 1],
    [1, 2, 0], [3, 1, 1],
    [-1, -1, 0], [2, 2, 1],
]);
chk('劫形就位（白(1,1)在盘上）', $koCtx['board'][1 * 9 + 1] === 2, '值=' . $koCtx['board'][1 * 9 + 1]);

$r = gmk_game_apply('go', $koCtx, [2, 1], 0);
chk('黑可以提掉劫子', !empty($r['ok']), $r['error'] ?? '');
chk('提子后白(1,1)被清空', $r['ctx']['board'][1 * 9 + 1] === 0);
chk('提子计入黑方', ($r['ctx']['extra']['cap'][0] ?? 0) === 1, json_encode($r['ctx']['extra']['cap']));

$r2 = gmk_game_apply('go', $r['ctx'], [1, 1], 1);
chk('白立刻提回被拒绝', empty($r2['ok']), $r2['error'] ?? '');
chk('提示里说明是打劫', !empty($r2['error']) && mb_strpos($r2['error'], '打劫') !== false, $r2['error'] ?? '');

section('围棋：弃手与终局');

$one = gmk_game_replay('go', 9, [[-1, -1, 0]]);
chk('只弃一手不终局', gmk_rules_result_go($one) === null);

$empty = gmk_game_replay('go', 9, [[-1, -1, 0], [-1, -1, 1]]);
chk('双方连续弃手即终局', gmk_rules_result_go($empty) !== null, var_export(gmk_rules_result_go($empty), true));
chk('空盘白方因贴目获胜', gmk_rules_result_go($empty) === 1, var_export(gmk_rules_result_go($empty), true));

$s = gmk_go_score($empty);
chk('9 路贴目 5.5', $s['komi'] == 5.5, $s['komi']);
chk('19 路贴目 7.5', gmk_go_komi(19) == 7.5, gmk_go_komi(19));

// 落子后弃手计数要清零
$after = gmk_game_replay('go', 9, [[-1, -1, 0], [4, 4, 1], [-1, -1, 0]]);
chk('落子会重置弃手计数', (int) ($after['extra']['passes'] ?? -1) === 1, json_encode($after['extra']));

section('围棋：数子');

$enclose = [];
for ($i = 2; $i <= 6; $i++) { $enclose[] = [$i, 2, 0]; $enclose[] = [-1, -1, 1]; }
for ($i = 3; $i <= 6; $i++) { $enclose[] = [6, $i, 0]; $enclose[] = [-1, -1, 1]; }
for ($i = 5; $i >= 2; $i--) { $enclose[] = [$i, 6, 0]; $enclose[] = [-1, -1, 1]; }
for ($i = 5; $i >= 3; $i--) { $enclose[] = [2, $i, 0]; $enclose[] = [-1, -1, 1]; }
// 在盘角放几颗白子：否则外侧空区只挨着黑棋，按中国规则整盘都算黑的
foreach ([[0, 0], [8, 0], [0, 8], [8, 8]] as [$cx, $cy]) {
    $enclose[] = [-1, -1, 0];
    $enclose[] = [$cx, $cy, 1];
}
$enc = gmk_game_replay('go', 9, $enclose);
$sc  = gmk_go_score($enc);
chk('黑方子数 16', $sc['black'] === 16, $sc['black']);
chk('白方子数 4', $sc['white'] === 4, $sc['white']);
chk('黑方围到 9 个空点', $sc['terrB'] === 9, $sc['terrB']);
chk('黑方总分 = 子 + 空', $sc['scoreB'] === 25, $sc['scoreB']);

section('围棋：棋盘尺寸');
$big = gmk_game_replay('go', 19, [[3, 3, 0]]);
chk('19 路棋盘 361 格', count($big['board']) === 361, count($big['board']));
chk('19 路落子生效', $big['board'][3 * 19 + 3] === 1);

/* ==================================================================
   中国象棋
   ================================================================== */
section('象棋：开局');

$init = gmk_chess_initial_board();
chk('棋盘 90 格', count($init) === 90, count($init));
chk('开局 32 枚棋子', count(array_filter($init, function ($c) { return $c !== '.'; })) === 32);
chk('红方 16 枚', count(array_filter($init, function ($c) { return gmk_chess_side($c) === 0; })) === 16);

$redMoves   = gmk_chess_legal_moves($init, 0);
$blackMoves = gmk_chess_legal_moves($init, 1);
chk('红方开局合法着法 44 步', count($redMoves) === 44, count($redMoves));
chk('黑方开局合法着法 44 步', count($blackMoves) === 44, count($blackMoves));

$ctx0 = ['game' => 'chess', 'n' => 9, 'moves' => [], 'board' => $init, 'extra' => []];

$r = gmk_rules_apply_chess($ctx0, [0, 0, 0, 1], 0);   // 红方去动黑方的车
chk('不能动对方的子', empty($r['ok']), $r['error'] ?? '');

$r = gmk_rules_apply_chess($ctx0, [0, 0, 0, 4], 1);   // 黑车穿过自己的卒
chk('车不能穿过棋子', empty($r['ok']), $r['error'] ?? '');

$r = gmk_rules_apply_chess($ctx0, [1, 0, 3, 1], 1);   // 黑马的马腿被象挡住
chk('蹩马腿被拒绝', empty($r['ok']), $r['error'] ?? '');

$r = gmk_rules_apply_chess($ctx0, [1, 0, 0, 2], 1);   // 黑马正常走日
chk('合法的马步被接受', !empty($r['ok']), $r['error'] ?? '');
chk('目标格变成马', ($r['ctx']['board'][2 * 9 + 0] ?? '') === 'n', $r['ctx']['board'][2 * 9 + 0] ?? '');
chk('起点已清空', ($r['ctx']['board'][0 * 9 + 1] ?? '') === '.');

$r = gmk_rules_apply_chess($ctx0, [1, 0, 1, 1], 1);   // 马不能走直线
chk('马不能走直线', empty($r['ok']), $r['error'] ?? '');

$r = gmk_rules_apply_chess($ctx0, [3, 0, 3, 3], 1);   // 黑士不能出九宫
chk('士不能出九宫', empty($r['ok']), $r['error'] ?? '');

$bb = array_fill(0, 90, '.');
$bb[0 * 9 + 4] = 'k';
$bb[9 * 9 + 4] = 'K';
$bb[4 * 9 + 4] = 'b';
$pm = gmk_chess_pseudo($bb, 4, 4);
$has = function ($list, $x, $y) { foreach ($list as $m) { if ($m[0] === $x && $m[1] === $y) return true; } return false; };
chk('象在己方半场能走田', $has($pm, 2, 2) && $has($pm, 6, 2), json_encode($pm));
chk('象不能过河', !$has($pm, 2, 6) && !$has($pm, 6, 6), json_encode($pm));

section('象棋：将军与将帅照面');

$b = array_fill(0, 90, '.');
$b[0 * 9 + 4] = 'k';
$b[5 * 9 + 4] = 'R';
$b[9 * 9 + 4] = 'K';
chk('车直线将军被识别', gmk_chess_in_check($b, 1) === true);

$b2 = array_fill(0, 90, '.');
$b2[0 * 9 + 4] = 'k';
$b2[9 * 9 + 4] = 'K';
chk('将帅照面被识别', gmk_chess_kings_face($b2) === true);
chk('照面视为被将军', gmk_chess_in_check($b2, 0) === true);

$b3 = $b2;
$b3[5 * 9 + 4] = 'P';
chk('中间有子不算照面', gmk_chess_kings_face($b3) === false);

section('象棋：将死与困毙');

// 将死：黑将(4,0)，红车占住 (3,1)(4,1)(5,1)
$mate = array_fill(0, 90, '.');
$mate[0 * 9 + 4] = 'k';
$mate[1 * 9 + 3] = 'R';
$mate[1 * 9 + 4] = 'R';
$mate[1 * 9 + 5] = 'R';
$mate[9 * 9 + 4] = 'K';
chk('将死局面确实被将军', gmk_chess_in_check($mate, 1) === true);
chk('将死局面黑方无着可走', count(gmk_chess_legal_moves($mate, 1)) === 0);
$ctxM = ['game' => 'chess', 'n' => 9, 'moves' => [[]], 'board' => $mate, 'extra' => []];
chk('将死判红方获胜', gmk_rules_result_chess($ctxM) === 0, var_export(gmk_rules_result_chess($ctxM), true));

// 困毙：黑将没被将军，但一步也走不了（黑士一让开就形成将帅照面）
$stale = array_fill(0, 90, '.');
$stale[0 * 9 + 4] = 'k';
$stale[1 * 9 + 4] = 'a';
$stale[5 * 9 + 3] = 'R';
$stale[5 * 9 + 5] = 'R';
$stale[9 * 9 + 4] = 'K';
chk('困毙局面并未被将军', gmk_chess_in_check($stale, 1) === false);
chk('困毙局面无着可走', count(gmk_chess_legal_moves($stale, 1)) === 0);
$ctxS = ['game' => 'chess', 'n' => 9, 'moves' => [[]], 'board' => $stale, 'extra' => []];
chk('困毙判红方获胜', gmk_rules_result_chess($ctxS) === 0, var_export(gmk_rules_result_chess($ctxS), true));

$ctxN = ['game' => 'chess', 'n' => 9, 'moves' => [], 'board' => $init, 'extra' => []];
chk('开局未终局', gmk_rules_result_chess($ctxN) === null);

section('象棋：炮');

$r = gmk_rules_apply_chess($ctx0, [1, 2, 1, 9], 1);   // 黑炮翻山吃红马
chk('炮翻山吃子合法', !empty($r['ok']), $r['error'] ?? '');
chk('目标格变成炮', ($r['ctx']['board'][9 * 9 + 1] ?? '') === 'c', $r['ctx']['board'][9 * 9 + 1] ?? '');

$r = gmk_rules_apply_chess($ctx0, [1, 2, 1, 0], 1);   // 炮想吃自己的马
chk('炮不能吃自己的子', empty($r['ok']), $r['error'] ?? '');

$r = gmk_rules_apply_chess($ctx0, [1, 2, 1, 7], 1);   // 想直接吃红炮，中间没有炮架
chk('炮没有炮架不能吃子', empty($r['ok']), $r['error'] ?? '');

section('象棋：重放');

$rp = gmk_game_replay('chess', 9, [[1, 9, 0, 7]]);    // 红马走日
chk('重放合法走法', count($rp['moves']) === 1, count($rp['moves']));
chk('重放后目标格有子', $rp['board'][7 * 9 + 0] === 'N', $rp['board'][7 * 9 + 0]);
chk('重放后起点清空', $rp['board'][9 * 9 + 1] === '.');

chk('重放非法走法会被丢弃', count(gmk_game_replay('chess', 9, [[1, 9, 1, 8]])['moves']) === 0);
chk('重放两步正常交替', count(gmk_game_replay('chess', 9, [[1, 9, 0, 7], [1, 0, 0, 2]])['moves']) === 2);

/* ==================================================================
   分发层
   ================================================================== */
section('多游戏分发');

$reg = gmk_game_registry();
chk('注册了三个游戏', count($reg) === 3 && isset($reg['gomoku'], $reg['go'], $reg['chess']), implode(',', array_keys($reg)));
chk('未知游戏回落到五子棋', gmk_game_valid('nope') === 'gomoku');
chk('围棋默认 9 路', gmk_game_meta('go')['default'] === 9);
chk('象棋尺寸被规范化', gmk_game_size_ok('chess', 99) === 9);
chk('五子棋尺寸被规范化', gmk_game_size_ok('gomoku', 9) === 15);

$g5 = gmk_game_replay('gomoku', 15, [[7, 7], [8, 8], [8, 7], [9, 9], [9, 7], [10, 10], [10, 7], [11, 11], [11, 7]]);
chk('五子棋重放 9 手', count($g5['moves']) === 9, count($g5['moves']));
chk('五子棋判定黑胜', gmk_rules_result_gomoku($g5) === 0, var_export(gmk_rules_result_gomoku($g5), true));

/* ================================================================== */
echo "\n" . str_repeat('=', 56) . "\n";
if ($FAIL === 0) {
    echo "\033[32m全部通过：{$PASS} 项\033[0m\n";
} else {
    echo "\033[31m失败 {$FAIL} 项\033[0m / 通过 {$PASS} 项\n";
    foreach ($FAILED as $f) {
        echo "   - {$f}\n";
    }
}
echo str_repeat('=', 56) . "\n";
exit($FAIL ? 1 : 0);
