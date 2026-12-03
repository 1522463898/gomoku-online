<?php
/**
 * 多游戏规则层（分发器）。
 *
 * 服务端是「唯一真相」：客户端只提交走法，服务端重放整盘棋来校验。
 * 每个游戏只需要实现两件事：
 *   gmk_rules_apply_<game>(array $ctx, array $move, int $player) → ['ok'=>bool,'error'=>..,'ctx'=>..]
 *   gmk_rules_result_<game>(array $ctx)                          → 0/1 胜者、2 和棋、null 未结束
 *
 * $ctx 结构：
 *   ['game'=>'go', 'n'=>9, 'moves'=>[[...],...], 'board'=>[...], 'extra'=>[...]]
 * board 是当前局面（一维），由 moves 重放得出。
 */

require_once __DIR__ . '/rules_go.php';
require_once __DIR__ . '/rules_chess.php';

/** 游戏注册表：新游戏只要在这里登记 + 实现两个函数即可 */
function gmk_game_registry()
{
    return [
        'gomoku' => [
            'name'    => '五子棋',
            'short'   => '五子棋',
            'icon'    => 'fa-solid fa-circle',
            'desc'    => '横竖斜任意方向连成五子即胜',
            'sizes'   => [15],
            'default' => 15,
            'tag'     => '经典',
        ],
        'go' => [
            'name'    => '围棋',
            'short'   => '围棋',
            'icon'    => 'fa-solid fa-circle-half-stroke',
            'desc'    => '围地吃子，双方连续弃手后数子定胜负',
            'sizes'   => [9, 13, 19],
            'default' => 9,
            'tag'     => '9/13/19 路',
        ],
        'chess' => [
            'name'    => '中国象棋',
            'short'   => '象棋',
            'icon'    => 'fa-solid fa-chess',
            'desc'    => '将死或困毙对方即胜',
            'sizes'   => [9],          // 9 列 × 10 行，尺寸固定
            'default' => 9,
            'tag'     => '9×10',
        ],
    ];
}

function gmk_game_valid($game)
{
    return isset(gmk_game_registry()[$game]) ? $game : 'gomoku';
}

function gmk_game_meta($game)
{
    $r = gmk_game_registry();
    return $r[$game] ?? $r['gomoku'];
}

/** 该游戏支持的棋盘尺寸是否合法 */
function gmk_game_size_ok($game, $size)
{
    $m = gmk_game_meta($game);
    return in_array((int) $size, $m['sizes'], true) ? (int) $size : (int) $m['default'];
}

/**
 * 游戏的起始局面。
 * 围棋/五子棋是空盘；象棋是固定开局 —— 重放必须从这里开始，不能是空盘。
 */
function gmk_game_blank_board($game, $n)
{
    if ($game === 'go') {
        return array_fill(0, $n * $n, 0);              // 0 空 / 1 黑 / 2 白
    }
    if ($game === 'chess') {
        return gmk_chess_initial_board();              // 固定开局
    }
    return array_fill(0, $n * $n, -1);                 // 五子棋：-1 空 / 0 黑 / 1 白
}

/**
 * 重放整盘棋，得到当前局面。
 *
 * 玩家一律由「第几手」推出来（黑先、严格交替），不从走法数组里取 ——
 * 因为象棋的走法是 [fx,fy,tx,ty]，第 3 个元素是目标列而不是玩家。
 */
function gmk_game_replay($game, $n, array $moves)
{
    $ctx = [
        'game'  => $game,
        'n'     => (int) $n,
        'moves' => [],
        'board' => gmk_game_blank_board($game, (int) $n),
        'extra' => [],
    ];
    $fn = 'gmk_rules_apply_' . $game;
    if (!function_exists($fn)) {
        return $ctx;
    }
    foreach ($moves as $mv) {
        if (!is_array($mv) || count($mv) < 2) {
            continue;
        }
        $player = count($ctx['moves']) % 2;
        $r = $fn($ctx, $mv, $player);
        if (empty($r['ok'])) {
            break;                                      // 遇到非法步就停，保证局面可信
        }
        $ctx = $r['ctx'];
        $ctx['moves'][] = $mv;
    }
    return $ctx;
}

/** 校验并应用一步棋 */
function gmk_game_apply($game, array $ctx, array $move, $player)
{
    $fn = 'gmk_rules_apply_' . $game;
    if (!function_exists($fn)) {
        return ['ok' => false, 'error' => '未知游戏规则', 'ctx' => $ctx];
    }
    $r = $fn($ctx, $move, (int) $player);
    if (!empty($r['ok'])) {
        $r['ctx']['moves'][] = $move;
    }
    return $r;
}

/** 判定当前局面是否已经分出胜负 */
function gmk_game_result($game, array $ctx)
{
    $fn = 'gmk_rules_result_' . $game;
    return function_exists($fn) ? $fn($ctx) : null;
}

/** 该游戏的「终局原因」文案，前端也能用 */
function gmk_game_reason_text($game, $reason)
{
    $map = [
        'five'    => '连成五子',
        'resign'  => '认输',
        'timeout' => '超时判负',
        'abandon' => '离开/掉线',
        'idle'    => '长时间没有落子',
        'draw'    => '和棋',
        'pass'    => '双方连续弃手，数子终局',
        'score'   => '数子定胜负',
        'capture' => '主将被吃',
        'mate'    => '将死',
        'stale'   => '困毙（无子可动）',
    ];
    return $map[$reason] ?? '结束';
}

/* ==================================================================
   五子棋
   ================================================================== */

function gmk_rules_apply_gomoku(array $ctx, array $move, $player)
{
    $n = (int) $ctx['n'];
    $x = isset($move[0]) ? (int) $move[0] : -1;
    $y = isset($move[1]) ? (int) $move[1] : -1;
    if ($x < 0 || $x >= $n || $y < 0 || $y >= $n) {
        return ['ok' => false, 'error' => '落子位置超出棋盘'];
    }
    if ($ctx['board'][$y * $n + $x] !== -1) {
        return ['ok' => false, 'error' => '这个位置已经有子了'];
    }
    $board = $ctx['board'];
    $board[$y * $n + $x] = (int) $player;
    $ctx['board'] = $board;
    return ['ok' => true, 'ctx' => $ctx];
}

function gmk_rules_result_gomoku(array $ctx)
{
    $n = (int) $ctx['n'];
    $last = end($ctx['moves']);
    if (!is_array($last)) {
        return null;
    }
    $x = (int) $last[0];
    $y = (int) $last[1];
    $p = (count($ctx['moves']) - 1) % 2;              // 最后一手是谁下的
    if (gmk_win_line($ctx['board'], $x, $y, $p, $n)) {
        return $p;
    }
    foreach ($ctx['board'] as $v) {
        if ($v === -1) {
            return null;
        }
    }
    return GMK_DRAW;
}
