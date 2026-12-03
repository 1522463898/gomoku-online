<?php
/**
 * 棋局核心逻辑：胜负判定、房间状态组装、战绩结算、观战在线状态。
 * 服务端只做「权威校验」（合法性 / 轮次 / 胜负 / 超时），
 * 走子强度由前端引擎负责（人机对战时由客户端提交 AI 着法）。
 */

const GMK_BLACK = 0;
const GMK_WHITE = 1;
const GMK_DRAW  = 2;

/** 从着法列表还原棋盘（一维数组，-1 空 / 0 黑 / 1 白） */
function gmk_board_from_moves(array $moves, $n = 15)
{
    $board = array_fill(0, $n * $n, -1);
    foreach ($moves as $m) {
        if (!is_array($m) || count($m) < 3) {
            continue;
        }
        [$x, $y, $p] = $m;
        if ($x >= 0 && $x < $n && $y >= 0 && $y < $n) {
            $board[(int) $y * $n + (int) $x] = (int) $p;
        }
    }
    return $board;
}

function gmk_moves_decode($room)
{
    $raw = $room['moves'] ?? null;
    if (is_array($raw)) {
        return $raw;
    }
    if (!is_string($raw) || $raw === '') {
        return [];
    }
    $j = json_decode($raw, true);
    return is_array($j) ? $j : [];
}

/** 判定 (x,y) 落子后是否连成五子；返回获胜的五颗棋子坐标，否则 null */
function gmk_win_line(array $board, $x, $y, $p, $n = 15)
{
    $dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    foreach ($dirs as [$dx, $dy]) {
        $cells = [[$x, $y]];
        foreach ([[1, 1], [-1, -1]] as [$sx, $sy]) {
            $cx = $x + $dx * $sx;
            $cy = $y + $dy * $sy;
            while ($cx >= 0 && $cx < $n && $cy >= 0 && $cy < $n && $board[$cy * $n + $cx] === $p) {
                $cells[] = [$cx, $cy];
                $cx += $dx * $sx;
                $cy += $dy * $sy;
            }
        }
        if (count($cells) >= 5) {
            return $cells;
        }
    }
    return null;
}

/* ------------------------------------------------------------------ 房间读取 */

function gmk_room_by_code($code)
{
    $code = strtoupper(trim((string) $code));
    if ($code === '') {
        return null;
    }
    return DB::one('SELECT * FROM ' . DB::q('rooms') . ' WHERE code = ?', [$code]);
}

function gmk_room_by_id($id)
{
    return DB::one('SELECT * FROM ' . DB::q('rooms') . ' WHERE id = ?', [(int) $id]);
}

function gmk_room_players(array $room)
{
    $ids = array_values(array_filter([(int) $room['black_id'], (int) $room['white_id']]));
    if (!$ids) {
        return [];
    }
    $ph  = implode(',', array_fill(0, count($ids), '?'));
    $rows = DB::all('SELECT * FROM ' . DB::q('users') . ' WHERE id IN (' . $ph . ')', $ids);
    $map  = [];
    foreach ($rows as $r) {
        $map[(int) $r['id']] = $r;
    }
    return $map;
}

/** 组装下发给客户端的房间状态 */
function gmk_room_state(array $room, $viewerId = 0)
{
    $moves = gmk_moves_decode($room);
    $n     = (int) $room['board_size'];
    $users = gmk_room_players($room);

    $side = function ($id, $nameFallback) use ($users) {
        $id = (int) $id;
        if ($id <= 0) {
            return null;
        }
        if (!isset($users[$id])) {
            return ['id' => $id, 'name' => $nameFallback !== '' ? $nameFallback : ('玩家' . $id), 'guest' => false, 'rating' => 1200, 'wins' => 0, 'losses' => 0, 'draws' => 0, 'games' => 0, 'winRate' => 0, 'online' => false];
        }
        return gmk_public_user($users[$id]);
    };

    $black = $side($room['black_id'], $room['black_name']);
    $white = $side($room['white_id'], $room['white_name']);

    // AI 座位用一个虚拟玩家表示
    $aiSide = (int) $room['ai_side'];
    if ($aiSide === GMK_BLACK) {
        $black = ['id' => -1, 'name' => 'AI · ' . gmk_ai_label((int) $room['ai_level']), 'guest' => false, 'isAI' => true, 'rating' => 0, 'wins' => 0, 'losses' => 0, 'draws' => 0, 'games' => 0, 'winRate' => 0, 'online' => true];
    } elseif ($aiSide === GMK_WHITE) {
        $white = ['id' => -1, 'name' => 'AI · ' . gmk_ai_label((int) $room['ai_level']), 'guest' => false, 'isAI' => true, 'rating' => 0, 'wins' => 0, 'losses' => 0, 'draws' => 0, 'games' => 0, 'winRate' => 0, 'online' => true];
    }

    $winCells = null;
    if (!empty($room['win_cells'])) {
        $wc = json_decode($room['win_cells'], true);
        if (is_array($wc)) {
            $winCells = $wc;
        }
    }

    $undoReq = null;
    if (!empty($room['undo_req'])) {
        $u = json_decode($room['undo_req'], true);
        if (is_array($u) && !empty($u['by'])) {
            $undoReq = [
                'by'    => (int) $u['by'],
                'name'  => $u['name'] ?? '',
                'plies' => (int) ($u['plies'] ?? 2),
            ];
        }
    }

    $lastMove = $moves ? end($moves) : null;
    $turnDeadline = null;
    $timeLeft     = null;
    if ((int) $room['status'] === 1 && (int) $room['time_limit'] > 0 && !empty($room['turn_started'])) {
        $left = (int) $room['time_limit'] - (time() - strtotime($room['turn_started']));
        $timeLeft = max(0, $left);
        $turnDeadline = date('Y-m-d H:i:s', strtotime($room['turn_started']) + (int) $room['time_limit']);
    }

    return [
        'id'             => (int) $room['id'],
        'code'           => $room['code'],
        'game'           => gmk_room_game($room),
        'gameInfo'       => gmk_game_info(gmk_room_game($room), gmk_game_replay(gmk_room_game($room), $n, $moves)),
        'title'          => $room['title'] !== '' ? $room['title'] : ($room['code'] . ' 的对局'),
        'status'         => (int) $room['status'],
        'turn'           => (int) $room['turn'],
        'version'        => (int) $room['version'],
        'boardSize'      => $n,
        'moveCount'      => count($moves),
        'moves'          => $moves,
        'lastMove'       => $lastMove ? [(int) $lastMove[0], (int) $lastMove[1], (int) $lastMove[2]] : null,
        'winner'         => (int) $room['winner'],
        'winReason'      => $room['win_reason'] !== '' ? $room['win_reason'] : null,
        'winCells'       => $winCells,
        'black'          => $black,
        'white'          => $white,
        'hostId'         => (int) $room['host_id'],
        'aiSide'         => $aiSide,
        'aiLevel'        => (int) $room['ai_level'],
        'isPublic'       => (int) $room['is_public'] === 1,
        'allowSpectate'  => (int) $room['allow_spectate'] === 1,
        'timeLimit'      => (int) $room['time_limit'],
        'timeLeft'       => $timeLeft,
        'undoRequest'    => $undoReq,
        'rematchCode'    => !empty($room['rematch_code']) ? $room['rematch_code'] : null,
        'createdAt'      => strtotime($room['created_at']) * 1000,
        'updatedAt'      => strtotime($room['updated_at']) * 1000,
        'finishedAt'     => $room['finished_at'] ? strtotime($room['finished_at']) * 1000 : null,
        'mySide'         => gmk_my_side($room, $viewerId),
    ];
}

function gmk_my_side(array $room, $viewerId)
{
    $viewerId = (int) $viewerId;
    if ($viewerId <= 0) {
        return -1;
    }
    if ((int) $room['black_id'] === $viewerId) {
        return GMK_BLACK;
    }
    if ((int) $room['white_id'] === $viewerId) {
        return GMK_WHITE;
    }
    return -1;
}

function gmk_ai_label($level)
{
    $map = [0 => '简单', 1 => '普通', 2 => '困难', 3 => '大师'];
    return $map[$level] ?? '困难';
}

/**
 * 创建一间房（建房 / 快速匹配 / 再来一局 共用）。
 * 双方座位都有人（或对手是 AI）时直接进入对局状态。
 */
function gmk_spawn_room(array $o)
{
    $game    = gmk_game_valid($o['game'] ?? 'gomoku');
    $aiSide  = array_key_exists('ai_side', $o) ? (int) $o['ai_side'] : -1;
    $blackId = (int) ($o['black_id'] ?? 0);
    $whiteId = (int) ($o['white_id'] ?? 0);
    $ready   = ($blackId > 0 && $whiteId > 0) || $aiSide >= 0;
    $size    = gmk_game_size_ok($game, $o['board_size'] ?? 0);

    $id = DB::insert('rooms', [
        'code'           => gmk_unique_room_code(),
        'game'           => $game,
        'title'          => mb_substr((string) ($o['title'] ?? ''), 0, 24),
        'host_id'        => (int) ($o['host_id'] ?? 0),
        'black_id'       => $blackId,
        'white_id'       => $whiteId,
        'black_name'     => mb_substr((string) ($o['black_name'] ?? ''), 0, 32),
        'white_name'     => mb_substr((string) ($o['white_name'] ?? ''), 0, 32),
        'ai_side'        => $aiSide,
        'ai_level'       => (int) ($o['ai_level'] ?? 2),
        'board_size'     => $size,
        'status'         => $ready ? 1 : 0,
        'turn'           => GMK_BLACK,
        'moves'          => '[]',
        'move_count'     => 0,
        'winner'         => -1,
        'version'        => 1,
        'is_public'      => !empty($o['is_public']) ? 1 : 0,
        'allow_spectate' => !empty($o['allow_spectate']) ? 1 : 0,
        'time_limit'     => (int) ($o['time_limit'] ?? 0),
        'turn_started'   => $ready ? DB::now() : null,
        'created_at'     => DB::now(),
        'updated_at'     => DB::now(),
    ]);
    return gmk_room_by_id($id);
}

/** 房间用的游戏标识（老数据没有该列时兜底成五子棋） */
function gmk_room_game(array $room)
{
    return gmk_game_valid($room['game'] ?? 'gomoku');
}

/**
 * 给界面用的游戏附加信息（提子数、比分预览、是否被将军…）。
 */
function gmk_game_info($game, array $ctx)
{
    if ($game === 'go') {
        $s = gmk_go_score($ctx);
        return [
            'cap'    => $ctx['extra']['cap'] ?? [0, 0],
            'passes' => (int) ($ctx['extra']['passes'] ?? 0),
            'komi'   => $s['komi'],
            'score'  => $s,
        ];
    }
    if ($game === 'chess') {
        $side = count($ctx['moves']) % 2;
        return [
            'check' => gmk_chess_in_check($ctx['board'], $side),
            'side'  => $side,
        ];
    }
    return [];
}

/* ------------------------------------------------------------------ 版本号 */

/** 任何状态变化都必须走它 —— 长轮询靠 version 判断是否需要下发 */
function gmk_bump($roomId, array $extra = [])
{
    $data = array_merge($extra, [
        'version'    => new GmkRaw('version + 1'),
        'updated_at' => DB::now(),
    ]);
    $sets = [];
    $bind = [];
    foreach ($data as $k => $v) {
        if ($v instanceof GmkRaw) {
            $sets[] = DB::q($k) . ' = ' . $v->sql;
        } else {
            $sets[] = DB::q($k) . ' = :' . $k;
            $bind[$k] = $v;
        }
    }
    $sql = 'UPDATE ' . DB::q('rooms') . ' SET ' . implode(', ', $sets) . ' WHERE id = :__id';
    $bind['__id'] = (int) $roomId;
    DB::run($sql, $bind);
    return (int) DB::val('SELECT version FROM ' . DB::q('rooms') . ' WHERE id = ?', [$roomId], 0);
}

/** 用于把原生 SQL 片段塞进 UPDATE */
class GmkRaw
{
    public $sql;
    public function __construct($sql) { $this->sql = $sql; }
}

/* ------------------------------------------------------------------ 聊天 / 在线 */

function gmk_log($roomId, $userId, $nickname, $text, $kind = 0)
{
    $text = trim((string) $text);
    if ($text === '' && $kind === 0) {
        return 0;
    }
    if (mb_strlen($text) > 120) {
        $text = mb_substr($text, 0, 120) . '…';
    }
    $id = DB::insert('chats', [
        'room_id'    => (int) $roomId,
        'user_id'    => (int) $userId,
        'nickname'   => mb_substr((string) $nickname, 0, 32),
        'body'       => $text,
        'kind'       => (int) $kind,
        'created_at' => DB::now(),
    ]);
    DB::run('UPDATE ' . DB::q('rooms') . ' SET chat_seq = chat_seq + 1 WHERE id = ?', [(int) $roomId]);
    return $id;
}

function gmk_presence_ping($roomId, $userId, $role = 0)
{
    try {
        DB::upsert('presence', [
            'room_id'   => (int) $roomId,
            'user_id'   => (int) $userId,
            'role'      => (int) $role,
            'last_seen' => DB::now(),
        ], ['room_id', 'user_id']);
    } catch (Throwable $e) { /* 忽略 */ }
}

function gmk_presence_list($roomId, $excludeIds = [])
{
    $rows = DB::all(
        'SELECT p.user_id, p.role, p.last_seen, u.nickname, u.is_guest FROM ' . DB::q('presence') . ' p'
        . ' LEFT JOIN ' . DB::q('users') . ' u ON u.id = p.user_id'
        . ' WHERE p.room_id = ? AND p.last_seen > ? ORDER BY p.last_seen DESC LIMIT 50',
        [(int) $roomId, gmk_ago(40)]
    );
    $out = [];
    foreach ($rows as $r) {
        if (in_array((int) $r['user_id'], $excludeIds, true)) {
            continue;
        }
        $out[] = [
            'id'     => (int) $r['user_id'],
            'name'   => $r['nickname'] !== null && $r['nickname'] !== '' ? $r['nickname'] : ('玩家' . $r['user_id']),
            'guest'  => !empty($r['is_guest']),
            'role'   => (int) $r['role'],
            'online' => strtotime($r['last_seen']) > time() - 20,
        ];
    }
    return $out;
}

/* ------------------------------------------------------------------ 结算 */

/**
 * 结束一局：写 matches、更新双方战绩与积分。幂等（status 已是 2 则不再结算）。
 * $winner: 0 黑胜 / 1 白胜 / 2 和棋 / -1 作废（只关房间，不记战绩）
 */
function gmk_finish(array $room, $winner, $reason, $winCells = null)
{
    if ((int) $room['status'] === 2) {
        return;
    }
    $roomId = (int) $room['id'];
    $n      = (int) $room['board_size'];
    $moves  = gmk_moves_decode($room);

    $vsAi   = (int) $room['ai_side'] >= 0;
    $reason = mb_substr((string) $reason, 0, 24);

    DB::run(
        'UPDATE ' . DB::q('rooms') . ' SET status = 2, winner = :w, win_reason = :r, win_cells = :c,'
        . ' finished_at = :f, updated_at = :f2, undo_req = NULL, version = version + 1 WHERE id = :id AND status <> 2',
        [
            'w' => (int) $winner, 'r' => $reason,
            'c' => $winCells ? json_encode($winCells) : '',
            'f' => DB::now(), 'f2' => DB::now(), 'id' => $roomId,
        ]
    );

    // 作废：只关房间，不写战绩、不动积分
    if ((int) $winner === -1) {
        return;
    }

    $blackId = (int) $room['black_id'];
    $whiteId = (int) $room['white_id'];
    $duration = max(0, time() - strtotime($room['created_at']));

    DB::insert('matches', [
        'room_id'    => $roomId,
        'black_id'   => $blackId,
        'white_id'   => $whiteId,
        'black_name' => $room['black_name'],
        'white_name' => $room['white_name'],
        'winner'     => (int) $winner,
        'reason'     => $reason,
        'move_count' => count($moves),
        'vs_ai'      => $vsAi ? 1 : 0,
        'ai_level'   => (int) $room['ai_level'],
        'duration'   => $duration,
        'created_at' => DB::now(),
    ]);

    if ($vsAi) {
        // 人机对局只统计「人类玩家」的 AI 战绩，不改变积分
        $humanId = (int) $room['ai_side'] === GMK_BLACK ? $whiteId : $blackId;
        if ($humanId > 0) {
            $humanSide = (int) $room['ai_side'] === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
            if ($winner === $humanSide) {
                DB::run('UPDATE ' . DB::q('users') . ' SET ai_wins = ai_wins + 1 WHERE id = ?', [$humanId]);
            } elseif ($winner !== GMK_DRAW) {
                DB::run('UPDATE ' . DB::q('users') . ' SET ai_losses = ai_losses + 1 WHERE id = ?', [$humanId]);
            }
        }
        return;
    }

    // 玩家对局：积分 + 战绩
    $bu = $blackId > 0 ? DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$blackId]) : null;
    $wu = $whiteId > 0 ? DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$whiteId]) : null;

    $sBlack = $winner === GMK_BLACK ? 1 : ($winner === GMK_DRAW ? 0.5 : 0);
    $sWhite = 1 - $sBlack;

    if ($bu && $wu) {
        [$nb, $nw] = gmk_elo((int) $bu['rating'], (int) $wu['rating'], $sBlack, $sWhite);
    } else {
        $nb = $bu ? (int) $bu['rating'] : 1200;
        $nw = $wu ? (int) $wu['rating'] : 1200;
    }

    $apply = function ($u, $score, $newRating) {
        if (!$u) {
            return;
        }
        $w = $score === 1 ? 1 : 0;
        $l = $score === 0 ? 1 : 0;
        $d = $score === 0.5 ? 1 : 0;
        $streak = $score === 1 ? ((int) $u['streak'] + 1) : 0;
        DB::run(
            'UPDATE ' . DB::q('users') . ' SET wins = wins + ?, losses = losses + ?, draws = draws + ?,'
            . ' games = games + 1, rating = ?, streak = ?, best_streak = CASE WHEN ? > best_streak THEN ? ELSE best_streak END'
            . ' WHERE id = ?',
            [$w, $l, $d, (int) $newRating, $streak, $streak, $streak, (int) $u['id']]
        );
    };
    $apply($bu, $sBlack, $nb);
    $apply($wu, $sWhite, $nw);
}

/** 简易 Elo，K = 24 */
function gmk_elo($ra, $rb, $sa, $sb)
{
    $ea = 1 / (1 + pow(10, ($rb - $ra) / 400));
    $eb = 1 - $ea;
    $k  = 24;
    return [
        (int) round($ra + $k * ($sa - $ea)),
        (int) round($rb + $k * ($sb - $eb)),
    ];
}

/* ------------------------------------------------------------------ 超时判负 */

/**
 * 落子限时到点自动判负。由 poll / place 等接口「惰性触发」，
 * 不需要后台常驻进程。
 */
function gmk_check_timeout(array $room)
{
    if ((int) $room['status'] !== 1 || (int) $room['time_limit'] <= 0 || empty($room['turn_started'])) {
        return $room;
    }
    if (time() - strtotime($room['turn_started']) <= (int) $room['time_limit']) {
        return $room;
    }
    $loser  = (int) $room['turn'];
    $winner = $loser === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
    $name   = $loser === GMK_BLACK ? $room['black_name'] : $room['white_name'];
    gmk_finish($room, $winner, 'timeout');
    gmk_log((int) $room['id'], 0, '系统', ($name ?: '一方') . ' 超时，判负', 1);
    return gmk_room_by_id((int) $room['id']);
}

/**
 * 对局进行中，一方掉线超过 grace 秒 → 直接判对方胜。
 *
 * 判据是「确实来过、但现在超过 grace 秒没动静」；
 * 从没出现过在线记录的一律不动，避免开局瞬间误判。
 */
function gmk_check_abandon(array $room, $grace = 45)
{
    if ((int) $room['status'] !== 1 || (int) $room['ai_side'] >= 0) {
        return $room;
    }
    $blackId = (int) $room['black_id'];
    $whiteId = (int) $room['white_id'];
    if ($blackId <= 0 || $whiteId <= 0) {
        return $room;
    }
    $rows = DB::all(
        'SELECT user_id, MAX(last_seen) AS ls FROM ' . DB::q('presence') . ' WHERE room_id = ? GROUP BY user_id',
        [(int) $room['id']]
    );
    $seen = [];
    foreach ($rows as $r) {
        $seen[(int) $r['user_id']] = strtotime($r['ls']);
    }
    $blackGone = isset($seen[$blackId]) && (time() - $seen[$blackId] > $grace);
    $whiteGone = isset($seen[$whiteId]) && (time() - $seen[$whiteId] > $grace);
    if ($blackGone === $whiteGone) {
        return $room;                       // 都在，或都没来过
    }

    $winner = $blackGone ? GMK_WHITE : GMK_BLACK;
    $name   = $blackGone ? $room['black_name'] : $room['white_name'];
    gmk_finish($room, $winner, 'abandon');
    gmk_log((int) $room['id'], 0, '系统', ($name ?: '一方') . ' 掉线超过 ' . $grace . ' 秒，判负', 1);
    return gmk_room_by_id((int) $room['id']);
}

/* ------------------------------------------------------------------ 闲置自动关闭 */

/**
 * 超过 idle_limit 秒没有落子 → 自动关闭房间（作废，不计战绩）。
 *  - 对局中：以最后一手的时间（turn_started）为基准
 *  - 等待中：以创建时间为基准（一直没人来就散掉）
 */
function gmk_check_idle(array $room)
{
    $limit = (int) gmk_cfg('app.idle_limit', 600);
    if ($limit <= 0) {
        return $room;
    }
    $status = (int) $room['status'];
    if ($status === 1) {
        $base = !empty($room['turn_started']) ? $room['turn_started'] : $room['created_at'];
    } elseif ($status === 0) {
        $base = $room['created_at'];
    } else {
        return $room;
    }
    if (time() - strtotime($base) <= $limit) {
        return $room;
    }

    $mins = max(1, (int) round($limit / 60));
    gmk_finish($room, -1, 'idle');
    gmk_log((int) $room['id'], 0, '系统', '超过 ' . $mins . ' 分钟没有落子，房间已自动关闭', 1);
    return gmk_room_by_id((int) $room['id']);
}

/**
 * 房间状态的统一「心跳检查」：闲置关闭 → 落子超时 → 掉线判负。
 * 所有会读房间状态的接口都调它，不需要常驻进程。
 */
function gmk_room_tick(array $room, $sweepAbandon = true)
{
    $room = gmk_check_idle($room);
    if ((int) $room['status'] !== 1) {
        return $room;
    }
    $room = gmk_check_timeout($room);
    if ((int) $room['status'] !== 1 || !$sweepAbandon) {
        return $room;
    }
    return gmk_check_abandon($room);
}

/* ------------------------------------------------------------------ 房间销毁 */

/** 彻底销毁房间（聊天、在线记录一并清掉）。历史战绩 matches 保留。 */
function gmk_destroy_room($roomId)
{
    $roomId = (int) $roomId;
    if ($roomId <= 0) {
        return false;
    }
    try {
        DB::delete('chats', ['room_id' => $roomId]);
        DB::delete('presence', ['room_id' => $roomId]);
        DB::delete('rooms', ['id' => $roomId]);
        return true;
    } catch (Throwable $e) {
        return false;
    }
}

/** 房间是不是已经没人了（在 grace 秒内没有任何在线记录） */
function gmk_room_empty($roomId, $grace = 40)
{
    $n = (int) DB::val(
        'SELECT COUNT(*) FROM ' . DB::q('presence') . ' WHERE room_id = ? AND last_seen > ?',
        [(int) $roomId, gmk_ago($grace)],
        0
    );
    return $n === 0;
}

/**
 * 定期清理：
 *   1. 已结束的房间 → 留 90 秒给「再来一局」，之后彻底销毁
 *   2. 等待中且没人的房间 → 销毁（创建者直接关掉页面的情况）
 *   3. 对局中但双方都跑了的房间 → 销毁
 * 由大厅接口惰性触发，最多 60 秒跑一次。
 */
function gmk_reap_stale_rooms()
{
    $stamp = GMK_ROOT . '/data/.reap';
    $last  = @filemtime($stamp);
    if ($last !== false && time() - $last < 60) {
        return;
    }
    if (!is_dir(dirname($stamp))) {
        @mkdir(dirname($stamp), 0777, true);
    }
    @touch($stamp);

    try {
        // 1) 已结束：90 秒后销毁
        $rows = DB::all(
            'SELECT id FROM ' . DB::q('rooms') . ' WHERE status = 2 AND finished_at IS NOT NULL AND finished_at < ? LIMIT 50',
            [gmk_ago(90)]
        );
        foreach ($rows as $r) {
            gmk_destroy_room((int) $r['id']);
        }

        // 2) 等待中：2 分钟没人 → 销毁
        $rows = DB::all(
            'SELECT id FROM ' . DB::q('rooms') . ' WHERE status = 0 AND updated_at < ? LIMIT 50',
            [gmk_ago(120)]
        );
        foreach ($rows as $r) {
            if (gmk_room_empty((int) $r['id'], 120)) {
                gmk_destroy_room((int) $r['id']);
            }
        }

        // 3) 对局中：双方都跑了 5 分钟 → 销毁
        $rows = DB::all(
            'SELECT id FROM ' . DB::q('rooms') . ' WHERE status = 1 AND updated_at < ? LIMIT 50',
            [gmk_ago(300)]
        );
        foreach ($rows as $r) {
            if (gmk_room_empty((int) $r['id'], 300)) {
                gmk_destroy_room((int) $r['id']);
            }
        }

        DB::run('DELETE FROM ' . DB::q('presence') . ' WHERE last_seen < ?', [gmk_ago(600)]);
    } catch (Throwable $e) { /* 忽略 */ }
}
