<?php
/**
 * 围棋规则引擎（服务端权威版）。
 *
 * 棋盘编码：一维数组，0 空 / 1 黑 / 2 白；玩家 0=黑 1=白，所以 棋子值 = 玩家 + 1。
 * 走法：[x, y]；x = -1 表示弃一手（pass）。
 *
 * 气/提子的递归思路移植自 weiqi-master 的 weiqi.py，
 * 另外补上了精确的打劫判定（单子提单子且成劫形）与中国规则数子终局。
 */

/** 贴目：白棋补偿。19 路 7.5 目，小棋盘按比例略减 */
function gmk_go_komi($n)
{
    if ($n >= 19) {
        return 7.5;
    }
    return $n >= 13 ? 6.5 : 5.5;
}

/** 邻居坐标（不含越界） */
function gmk_go_neighbors($x, $y, $n)
{
    $out = [];
    if ($x > 0)     { $out[] = [$x - 1, $y]; }
    if ($x < $n - 1) { $out[] = [$x + 1, $y]; }
    if ($y > 0)     { $out[] = [$x, $y - 1]; }
    if ($y < $n - 1) { $out[] = [$x, $y + 1]; }
    return $out;
}

/**
 * 求 (x,y) 所在棋串：返回 ['stones'=>[[x,y]...], 'libs'=>气数]
 * 迭代式洪泛，避免大棋串递归爆栈。
 */
function gmk_go_group(array $board, $n, $x, $y)
{
    $color = $board[$y * $n + $x];
    if ($color === 0) {
        return ['stones' => [], 'libs' => 0];
    }
    $seen  = [$y * $n + $x => true];
    $stack = [[$x, $y]];
    $stones = [];
    $libSet = [];
    while ($stack) {
        [$cx, $cy] = array_pop($stack);
        $stones[] = [$cx, $cy];
        foreach (gmk_go_neighbors($cx, $cy, $n) as [$nx, $ny]) {
            $idx = $ny * $n + $nx;
            $v   = $board[$idx];
            if ($v === 0) {
                $libSet[$idx] = true;
            } elseif ($v === $color && !isset($seen[$idx])) {
                $seen[$idx] = true;
                $stack[] = [$nx, $ny];
            }
        }
    }
    return ['stones' => $stones, 'libs' => count($libSet)];
}

/** 清掉某一方所有无气的棋串，返回被提的棋子坐标 */
function gmk_go_capture_dead(array &$board, $n, $color)
{
    $dead = [];
    $checked = [];
    for ($i = 0; $i < $n * $n; $i++) {
        if ($board[$i] !== $color || isset($checked[$i])) {
            continue;
        }
        $x = $i % $n;
        $y = intdiv($i, $n);
        $g = gmk_go_group($board, $n, $x, $y);
        foreach ($g['stones'] as [$sx, $sy]) {
            $checked[$sy * $n + $sx] = true;
        }
        if ($g['libs'] === 0) {
            foreach ($g['stones'] as [$sx, $sy]) {
                $board[$sy * $n + $sx] = 0;
                $dead[] = [$sx, $sy];
            }
        }
    }
    return $dead;
}

/** 棋盘指纹（用于打劫判定） */
function gmk_go_hash(array $board)
{
    return crc32(implode('', $board));
}

/**
 * 落子 / 弃手。
 * 校验：位置合法 → 非自杀 → 不违反打劫。
 */
function gmk_rules_apply_go(array $ctx, array $move, $player)
{
    $n = (int) $ctx['n'];
    $x = isset($move[0]) ? (int) $move[0] : -2;
    $y = isset($move[1]) ? (int) $move[1] : -2;

    $extra = $ctx['extra'] + ['cap' => [0, 0], 'passes' => 0, 'hist' => [], 'last' => null];
    $color = (int) $player + 1;

    /* ---------- 弃一手 ---------- */
    if ($x === -1) {
        $extra['passes'] = (int) $extra['passes'] + 1;
        $extra['last']   = null;
        $extra['hist'][] = gmk_go_hash($ctx['board']);
        $ctx['extra'] = $extra;
        return ['ok' => true, 'ctx' => $ctx];
    }

    if ($x < 0 || $x >= $n || $y < 0 || $y >= $n) {
        return ['ok' => false, 'error' => '落子位置超出棋盘'];
    }
    if ($ctx['board'][$y * $n + $x] !== 0) {
        return ['ok' => false, 'error' => '这个位置已经有子了'];
    }

    /* ---------- 试下 ---------- */
    $board = $ctx['board'];
    $board[$y * $n + $x] = $color;
    $opp = $color === 1 ? 2 : 1;

    // 先提对方的死子
    $dead = gmk_go_capture_dead($board, $n, $opp);

    // 再看自己有没有气（没有就是自杀，除非刚好提了子）
    $own = gmk_go_group($board, $n, $x, $y);
    if ($own['libs'] === 0) {
        return ['ok' => false, 'error' => '这一手是自杀（自己没气了）'];
    }

    /* ---------- 打劫 ---------- */
    // 提了且仅提了一子，同时自己这一块只剩一口气 → 是劫形；
    // 再用「新局面是否等于两手前的局面」做最终判定（标准 simple ko）。
    $ko = null;
    if (count($dead) === 1 && $own['libs'] === 1) {
        $ko = $dead[0];
    }
    $newHash = gmk_go_hash($board);
    $hist    = $extra['hist'];
    if ($ko !== null && count($hist) >= 2 && $newHash === $hist[count($hist) - 2]) {
        return ['ok' => false, 'error' => '打劫：不能立刻提回，请先找劫材'];
    }

    /* ---------- 落子成功 ---------- */
    if ($dead) {
        $idx = $color === 1 ? 0 : 1;                   // cap[0]=黑提子数, cap[1]=白提子数
        $extra['cap'][$idx] = (int) $extra['cap'][$idx] + count($dead);
    }
    $extra['passes'] = 0;
    $extra['last']   = [$x, $y];
    $extra['ko']     = $ko;
    $hist[]          = $newHash;
    if (count($hist) > 12) {
        $hist = array_slice($hist, -12);               // 只留最近几手做劫争判定
    }
    $extra['hist'] = $hist;

    $ctx['board'] = $board;
    $ctx['extra'] = $extra;
    return ['ok' => true, 'ctx' => $ctx];
}

/**
 * 中国规则数子：己方棋子数 + 己方单独围住的空点数，白方加贴目。
 */
function gmk_go_score(array $ctx)
{
    $n     = (int) $ctx['n'];
    $board = $ctx['board'];
    $black = 0;
    $white = 0;
    $terr  = [0, 0];                                   // 黑/白 各自围到的空点
    $seen  = [];

    for ($i = 0; $i < $n * $n; $i++) {
        if ($board[$i] === 1) { $black++; continue; }
        if ($board[$i] === 2) { $white++; continue; }
        if (isset($seen[$i])) { continue; }

        // 洪泛一块空区，看它四周贴的是谁
        $region = [];
        $stack  = [[$i % $n, intdiv($i, $n)]];
        $seen[$i] = true;
        $touch = [1 => false, 2 => false];
        while ($stack) {
            [$cx, $cy] = array_pop($stack);
            $region[] = $cy * $n + $cx;
            foreach (gmk_go_neighbors($cx, $cy, $n) as [$nx, $ny]) {
                $idx = $ny * $n + $nx;
                $v   = $board[$idx];
                if ($v === 0) {
                    if (!isset($seen[$idx])) {
                        $seen[$idx] = true;
                        $stack[] = [$nx, $ny];
                    }
                } else {
                    $touch[$v] = true;
                }
            }
        }
        if ($touch[1] && !$touch[2]) {
            $terr[0] += count($region);
        } elseif ($touch[2] && !$touch[1]) {
            $terr[1] += count($region);
        }
        // 双方都贴到 = 公气，谁都不算
    }

    $komi = gmk_go_komi($n);
    $sb = $black + $terr[0];
    $sw = $white + $terr[1] + $komi;
    return [
        'black'   => $black,
        'white'   => $white,
        'terrB'   => $terr[0],
        'terrW'   => $terr[1],
        'scoreB'  => $sb,
        'scoreW'  => $sw,
        'komi'    => $komi,
    ];
}

/** 终局判定：双方连续弃手 → 数子 */
function gmk_rules_result_go(array $ctx)
{
    $extra  = $ctx['extra'] ?? [];
    $passes = (int) ($extra['passes'] ?? 0);
    if ($passes < 2) {
        return null;
    }
    $s = gmk_go_score($ctx);
    if ($s['scoreB'] > $s['scoreW']) {
        return 0;
    }
    if ($s['scoreW'] > $s['scoreB']) {
        return 1;
    }
    return GMK_DRAW;
}
