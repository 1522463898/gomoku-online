<?php
/**
 * 中国象棋规则引擎（服务端权威版）。
 *
 * 棋盘：9 列 × 10 行，一维数组，index = y*9 + x。
 * 棋子：'.' 空；大写 = 红方（玩家 0，在下方）；小写 = 黑方（玩家 1，在上方）
 *   K/k 帅将   A/a 仕士   B/b 相象   N/n 马   R/r 车   C/c 炮   P/p 兵卒
 * 走法：[fx, fy, tx, ty]
 *
 * 规则参考 Chess-master（itlwei）的实现思路重写：
 * 走法生成 → 过滤掉「走完自己被将军」的着法 → 无着可走即负（将死 / 困毙都算负）。
 */

const GMK_CHESS_W = 9;
const GMK_CHESS_H = 10;

function gmk_chess_initial_board()
{
    $rows = [
        'rnbakabnr',
        '.........',
        '.c.....c.',
        'p.p.p.p.p',
        '.........',
        '.........',
        'P.P.P.P.P',
        '.C.....C.',
        '.........',
        'RNBAKABNR',
    ];
    return str_split(implode('', $rows));
}

function gmk_chess_is_red($ch)
{
    return $ch !== '.' && $ch >= 'A' && $ch <= 'Z';
}

/** 棋子属于哪一方：0 红 / 1 黑 / -1 空 */
function gmk_chess_side($ch)
{
    if ($ch === '.' || $ch === '') {
        return -1;
    }
    return gmk_chess_is_red($ch) ? 0 : 1;
}

function gmk_chess_piece_side_ok($ch, $side)
{
    return gmk_chess_side($ch) === (int) $side;
}

function gmk_chess_at(array $b, $x, $y)
{
    if ($x < 0 || $x >= GMK_CHESS_W || $y < 0 || $y >= GMK_CHESS_H) {
        return '#';
    }
    return $b[$y * GMK_CHESS_W + $x];
}

/** 九宫格范围 */
function gmk_chess_in_palace($x, $y, $side)
{
    if ($x < 3 || $x > 5) {
        return false;
    }
    return $side === 0 ? ($y >= 7 && $y <= 9) : ($y >= 0 && $y <= 2);
}

/** 是否在己方半场（没过河） */
function gmk_chess_own_half($y, $side)
{
    return $side === 0 ? ($y >= 5) : ($y <= 4);
}

/**
 * 生成某个棋子的伪合法着法（不考虑自己是否被将军）。
 * 返回 [[tx,ty], ...]
 */
function gmk_chess_pseudo(array $b, $x, $y)
{
    $ch = gmk_chess_at($b, $x, $y);
    if ($ch === '.' || $ch === '#') {
        return [];
    }
    $side = gmk_chess_side($ch);
    $t    = strtoupper($ch);
    $out  = [];

    $add = function ($tx, $ty) use (&$out, $b, $side) {
        if ($tx < 0 || $tx >= GMK_CHESS_W || $ty < 0 || $ty >= GMK_CHESS_H) {
            return false;
        }
        $target = $b[$ty * GMK_CHESS_W + $tx];
        if ($target !== '.' && gmk_chess_side($target) === $side) {
            return false;                                  // 自己的子，不能吃
        }
        $out[] = [$tx, $ty];
        return $target === '.';                            // 返回是否为空（射线可继续）
    };

    switch ($t) {
        case 'K':                                          // 帅/将：九宫内走一步直线
            foreach ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [$dx, $dy]) {
                $tx = $x + $dx;
                $ty = $y + $dy;
                if (gmk_chess_in_palace($tx, $ty, $side)) {
                    $add($tx, $ty);
                }
            }
            break;

        case 'A':                                          // 仕/士：九宫内走一步斜线
            foreach ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as [$dx, $dy]) {
                $tx = $x + $dx;
                $ty = $y + $dy;
                if (gmk_chess_in_palace($tx, $ty, $side)) {
                    $add($tx, $ty);
                }
            }
            break;

        case 'B':                                          // 相/象：走田，塞象眼，不过河
            foreach ([[2, 2], [2, -2], [-2, 2], [-2, -2]] as [$dx, $dy]) {
                $tx = $x + $dx;
                $ty = $y + $dy;
                if ($tx < 0 || $tx >= GMK_CHESS_W || $ty < 0 || $ty >= GMK_CHESS_H) {
                    continue;
                }
                if (!gmk_chess_own_half($ty, $side)) {
                    continue;                                  // 象不过河
                }
                if ($b[($y + intdiv($dy, 2)) * GMK_CHESS_W + ($x + intdiv($dx, 2))] !== '.') {
                    continue;                                  // 象眼被塞
                }
                $add($tx, $ty);
            }
            break;

        case 'N':                                          // 马：走日，蹩马腿
            foreach ([[1, 2], [1, -2], [-1, 2], [-1, -2], [2, 1], [2, -1], [-2, 1], [-2, -1]] as [$dx, $dy]) {
                $tx = $x + $dx;
                $ty = $y + $dy;
                if ($tx < 0 || $tx >= GMK_CHESS_W || $ty < 0 || $ty >= GMK_CHESS_H) {
                    continue;
                }
                // 马腿：沿「走两格」的那个方向的第一格
                $lx = $x + (abs($dx) === 2 ? intdiv($dx, 2) : 0);
                $ly = $y + (abs($dy) === 2 ? intdiv($dy, 2) : 0);
                if ($b[$ly * GMK_CHESS_W + $lx] !== '.') {
                    continue;
                }
                $add($tx, $ty);
            }
            break;

        case 'R':                                          // 车：直线走到底
            foreach ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [$dx, $dy]) {
                $tx = $x + $dx;
                $ty = $y + $dy;
                while ($add($tx, $ty)) {
                    $tx += $dx;
                    $ty += $dy;
                }
            }
            break;

        case 'C':                                          // 炮：走同车，吃子要翻一座山
            foreach ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [$dx, $dy]) {
                $tx = $x + $dx;
                $ty = $y + $dy;
                // 第一段：空格随便走
                while ($tx >= 0 && $tx < GMK_CHESS_W && $ty >= 0 && $ty < GMK_CHESS_H
                       && $b[$ty * GMK_CHESS_W + $tx] === '.') {
                    $out[] = [$tx, $ty];
                    $tx += $dx;
                    $ty += $dy;
                }
                // 找到炮架
                if ($tx < 0 || $tx >= GMK_CHESS_W || $ty < 0 || $ty >= GMK_CHESS_H) {
                    continue;
                }
                $tx += $dx;
                $ty += $dy;
                // 炮架之后的第一颗子，如果是敌子就能吃
                while ($tx >= 0 && $tx < GMK_CHESS_W && $ty >= 0 && $ty < GMK_CHESS_H) {
                    $target = $b[$ty * GMK_CHESS_W + $tx];
                    if ($target !== '.') {
                        if (gmk_chess_side($target) !== $side) {
                            $out[] = [$tx, $ty];
                        }
                        break;
                    }
                    $tx += $dx;
                    $ty += $dy;
                }
            }
            break;

        case 'P':                                          // 兵/卒：向前一步，过河后可以横走
            $fy = $side === 0 ? -1 : 1;                    // 红方往上（y 减小）
            $add($x, $y + $fy);
            if (!gmk_chess_own_half($y, $side)) {          // 已经过河
                $add($x - 1, $y);
                $add($x + 1, $y);
            }
            break;
    }

    return $out;
}

/** 找某方将/帅的位置，返回 [x,y] 或 null */
function gmk_chess_king_pos(array $b, $side)
{
    $want = $side === 0 ? 'K' : 'k';
    for ($i = 0; $i < GMK_CHESS_W * GMK_CHESS_H; $i++) {
        if ($b[$i] === $want) {
            return [$i % GMK_CHESS_W, intdiv($i, GMK_CHESS_W)];
        }
    }
    return null;
}

/** 将帅是否照面（同一列且中间无子） */
function gmk_chess_kings_face(array $b)
{
    $rk = gmk_chess_king_pos($b, 0);
    $bk = gmk_chess_king_pos($b, 1);
    if (!$rk || !$bk || $rk[0] !== $bk[0]) {
        return false;
    }
    $x = $rk[0];
    $y1 = min($rk[1], $bk[1]);
    $y2 = max($rk[1], $bk[1]);
    for ($y = $y1 + 1; $y < $y2; $y++) {
        if ($b[$y * GMK_CHESS_W + $x] !== '.') {
            return false;
        }
    }
    return true;
}

/** (tx,ty) 是否被 $bySide 攻击 */
function gmk_chess_attacked(array $b, $tx, $ty, $bySide)
{
    for ($i = 0; $i < GMK_CHESS_W * GMK_CHESS_H; $i++) {
        $ch = $b[$i];
        if ($ch === '.' || gmk_chess_side($ch) !== $bySide) {
            continue;
        }
        $fx = $i % GMK_CHESS_W;
        $fy = intdiv($i, GMK_CHESS_W);
        foreach (gmk_chess_pseudo($b, $fx, $fy) as [$mx, $my]) {
            if ($mx === $tx && $my === $ty) {
                return true;
            }
        }
    }
    return false;
}

/** $side 是否被将军（含将帅照面） */
function gmk_chess_in_check(array $b, $side)
{
    if (gmk_chess_kings_face($b)) {
        return true;
    }
    $k = gmk_chess_king_pos($b, $side);
    if (!$k) {
        return true;                                       // 将没了，等于被将死
    }
    return gmk_chess_attacked($b, $k[0], $k[1], $side === 0 ? 1 : 0);
}

/** 把一步棋落到棋盘上，返回新棋盘 */
function gmk_chess_do_move(array $b, $fx, $fy, $tx, $ty)
{
    $b[$ty * GMK_CHESS_W + $tx] = $b[$fy * GMK_CHESS_W + $fx];
    $b[$fy * GMK_CHESS_W + $fx] = '.';
    return $b;
}

/** 某方全部合法着法：[[fx,fy,tx,ty], ...] */
function gmk_chess_legal_moves(array $b, $side)
{
    $out = [];
    for ($i = 0; $i < GMK_CHESS_W * GMK_CHESS_H; $i++) {
        $ch = $b[$i];
        if ($ch === '.' || gmk_chess_side($ch) !== (int) $side) {
            continue;
        }
        $fx = $i % GMK_CHESS_W;
        $fy = intdiv($i, GMK_CHESS_W);
        foreach (gmk_chess_pseudo($b, $fx, $fy) as [$tx, $ty]) {
            $nb = gmk_chess_do_move($b, $fx, $fy, $tx, $ty);
            if (!gmk_chess_in_check($nb, $side)) {
                $out[] = [$fx, $fy, $tx, $ty];
            }
        }
    }
    return $out;
}

/**
 * 校验并落子。
 * 只接受「在合法着法列表里」的走法 —— 所以客户端改代码也作弊不了。
 */
function gmk_rules_apply_chess(array $ctx, array $move, $player)
{
    if (count($move) < 4) {
        return ['ok' => false, 'error' => '走法格式不对'];
    }
    [$fx, $fy, $tx, $ty] = array_map('intval', array_slice($move, 0, 4));
    $board = $ctx['board'];
    $side  = (int) $player;

    if ($fx < 0 || $fx >= GMK_CHESS_W || $fy < 0 || $fy >= GMK_CHESS_H
        || $tx < 0 || $tx >= GMK_CHESS_W || $ty < 0 || $ty >= GMK_CHESS_H) {
        return ['ok' => false, 'error' => '走法超出棋盘'];
    }
    $ch = $board[$fy * GMK_CHESS_W + $fx];
    if ($ch === '.') {
        return ['ok' => false, 'error' => '起点没有棋子'];
    }
    if (gmk_chess_side($ch) !== $side) {
        return ['ok' => false, 'error' => '这不是你的棋子'];
    }

    foreach (gmk_chess_legal_moves($board, $side) as $m) {
        if ($m[0] === $fx && $m[1] === $fy && $m[2] === $tx && $m[3] === $ty) {
            $ctx['board'] = gmk_chess_do_move($board, $fx, $fy, $tx, $ty);
            return ['ok' => true, 'ctx' => $ctx];
        }
    }
    return ['ok' => false, 'error' => '这一步走不了（被将军 / 蹩马腿 / 塞象眼等）'];
}

/**
 * 终局：轮到谁走谁无着可走 → 对方胜（将死和困毙在中国象棋里都判负）。
 */
function gmk_rules_result_chess(array $ctx)
{
    $board = $ctx['board'];
    $side  = count($ctx['moves']) % 2;
    if (!gmk_chess_king_pos($board, $side)) {
        return $side === 0 ? 1 : 0;
    }
    if (empty(gmk_chess_legal_moves($board, $side))) {
        return $side === 0 ? 1 : 0;
    }
    return null;
}
