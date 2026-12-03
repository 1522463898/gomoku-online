<?php
/**
 * 房间 / 对局接口：建房、邀请加入、落子、长轮询同步、聊天、认输悔棋、观战、匹配。
 *
 * 并发安全：所有会改变棋局的操作都用 `WHERE version = ?` 做乐观锁，
 * 抢输的一方拿到 rowCount = 0，接口返回最新状态让前端自动对齐。
 */

function gmk_role_of(array $room, $userId)
{
    $s = gmk_my_side($room, $userId);
    return $s === GMK_BLACK ? 1 : ($s === GMK_WHITE ? 2 : 0);
}

/* ------------------------------------------------------------------ 大厅 */

function api_lobby()
{
    gmk_reap_stale_rooms();

    $filter = (string) gmk_param('game', '');
    $where  = 'is_public = 1 AND status < 2';
    $bind   = [];
    if ($filter !== '' && isset(gmk_game_registry()[$filter])) {
        $where .= ' AND game = ?';
        $bind[] = $filter;
    }

    $rooms = DB::all(
        'SELECT * FROM ' . DB::q('rooms') . ' WHERE ' . $where
        . ' ORDER BY (status = 0) DESC, updated_at DESC LIMIT 30',
        $bind
    );

    $spec = [];
    $rows = DB::all(
        'SELECT room_id, COUNT(*) AS c FROM ' . DB::q('presence')
        . ' WHERE last_seen > ? GROUP BY room_id',
        [gmk_ago(30)]
    );
    foreach ($rows as $r) {
        $spec[(int) $r['room_id']] = (int) $r['c'];
    }

    $list = [];
    foreach ($rooms as $r) {
        $g = gmk_room_game($r);
        $list[] = [
            'code'       => $r['code'],
            'game'       => $g,
            'gameName'   => gmk_game_meta($g)['short'],
            'title'      => $r['title'] !== '' ? $r['title'] : ($r['code'] . ' 的对局'),
            'status'     => (int) $r['status'],
            'boardSize'  => (int) $r['board_size'],
            'moveCount'  => (int) $r['move_count'],
            'blackName'  => (int) $r['ai_side'] === GMK_BLACK ? ('AI · ' . gmk_ai_label((int) $r['ai_level'])) : ($r['black_name'] ?: '空位'),
            'whiteName'  => (int) $r['ai_side'] === GMK_WHITE ? ('AI · ' . gmk_ai_label((int) $r['ai_level'])) : ($r['white_name'] ?: '空位'),
            'blackId'    => (int) $r['black_id'],
            'whiteId'    => (int) $r['white_id'],
            'vsAi'       => (int) $r['ai_side'] >= 0,
            'aiLevel'    => (int) $r['ai_level'],
            'spectators' => $spec[(int) $r['id']] ?? 0,
            'allowSpectate' => (int) $r['allow_spectate'] === 1,
            'updatedAt'  => strtotime($r['updated_at']) * 1000,
            'createdAt'  => strtotime($r['created_at']) * 1000,
        ];
    }

    // 按游戏统计「对局中 / 等待中」，大厅可以分标签展示
    $byGame = [];
    foreach (gmk_game_registry() as $k => $meta) {
        $byGame[$k] = [
            'playing' => (int) DB::val('SELECT COUNT(*) FROM ' . DB::q('rooms') . ' WHERE game = ? AND status = 1', [$k], 0),
            'waiting' => (int) DB::val('SELECT COUNT(*) FROM ' . DB::q('rooms') . ' WHERE game = ? AND status = 0 AND is_public = 1', [$k], 0),
        ];
    }

    $online = (int) DB::val('SELECT COUNT(*) FROM ' . DB::q('users') . ' WHERE last_seen > ?', [gmk_ago(40)], 0);
    $playing = (int) DB::val('SELECT COUNT(*) FROM ' . DB::q('rooms') . ' WHERE status = 1', [], 0);
    $waiting = (int) DB::val('SELECT COUNT(*) FROM ' . DB::q('rooms') . ' WHERE status = 0 AND is_public = 1', [], 0);
    $today = (int) DB::val('SELECT COUNT(*) FROM ' . DB::q('matches') . ' WHERE created_at >= ?', [date('Y-m-d 00:00:00')], 0);

    gmk_ok([
        'rooms' => $list,
        'games' => gmk_game_public_list(),
        'stats' => [
            'online'  => $online,
            'playing' => $playing,
            'waiting' => $waiting,
            'todayGames' => $today,
            'byGame'  => $byGame,
        ],
        'serverTime' => time() * 1000,
    ]);
}

/** 暴露给前端的游戏清单 */
function gmk_game_public_list()
{
    $out = [];
    foreach (gmk_game_registry() as $k => $m) {
        $out[] = [
            'id'      => $k,
            'name'    => $m['name'],
            'short'   => $m['short'],
            'icon'    => $m['icon'],
            'desc'    => $m['desc'],
            'sizes'   => $m['sizes'],
            'default' => $m['default'],
            'tag'     => $m['tag'],
        ];
    }
    return $out;
}

/* ------------------------------------------------------------------ 建房 */

function api_room_create()
{
    $me = gmk_ensure_user();

    $game     = gmk_game_valid(gmk_param('game', 'gomoku'));
    $mode     = (string) gmk_param('mode', 'open');       // open | ai | private
    $boardSize = gmk_game_size_ok($game, gmk_int('boardSize', 0));
    $aiLevel  = gmk_clamp(gmk_int('aiLevel', 2), 0, 3);
    $aiSide   = gmk_clamp(gmk_int('aiSide', GMK_WHITE), 0, 1);
    $mySide   = gmk_clamp(gmk_int('mySide', GMK_BLACK), 0, 1);
    $isPublic = gmk_bool('isPublic', $mode === 'open');
    $allowSpec = gmk_bool('allowSpectate', gmk_cfg('app.spectate_enabled', true));
    $timeLimit = gmk_clamp(gmk_int('timeLimit', (int) gmk_cfg('app.time_limit', 0)), 0, 3600);
    $title    = mb_substr(trim((string) gmk_param('title', '')), 0, 24);

    if ($mode === 'ai' && $mySide === $aiSide) {
        $mySide = $aiSide === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
    }

    $nick = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $me['id']);
    $isAi = $mode === 'ai';

    $room = gmk_spawn_room([
        'game'           => $game,
        'board_size'     => $boardSize,
        'title'          => $title !== '' ? $title : ($nick . ' 的' . gmk_game_meta($game)['short'] . '棋局'),
        'host_id'        => (int) $me['id'],
        'black_id'       => $mySide === GMK_BLACK ? (int) $me['id'] : 0,
        'white_id'       => $mySide === GMK_WHITE ? (int) $me['id'] : 0,
        'black_name'     => $mySide === GMK_BLACK ? $nick : '',
        'white_name'     => $mySide === GMK_WHITE ? $nick : '',
        'ai_side'        => $isAi ? $aiSide : -1,
        'ai_level'       => $aiLevel,
        'is_public'      => $isPublic,
        'allow_spectate' => $allowSpec,
        'time_limit'     => $timeLimit,
    ]);

    $id = (int) $room['id'];
    gmk_log($id, 0, '系统', gmk_game_meta($game)['name'] . '房间已创建，把链接发给好友即可邀请对战', 1);
    gmk_presence_ping($id, (int) $me['id'], gmk_role_of($room, (int) $me['id']));

    $b = gmk_room_bundle($room, (int) $me['id'], 0);
    $b['url'] = gmk_share_url($room['code']);
    gmk_ok($b);
}

function gmk_share_url($code)
{
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $host   = $_SERVER['HTTP_HOST'] ?? 'localhost';
    $base   = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/');
    return $scheme . '://' . $host . $base . '/#/room/' . $code;
}

/* ------------------------------------------------------------------ 加入 / 观战 */

function api_room_join()
{
    $me   = gmk_ensure_user();
    $code = (string) gmk_param('code', '');
    $room = gmk_room_by_code($code);
    if (!$room) {
        gmk_err('房间已经销毁了', 410, ['room_gone' => true]);
    }
    $room = gmk_room_tick($room);
    $uid  = (int) $me['id'];
    $side = gmk_my_side($room, $uid);

    if ($side >= 0) {
        // 已经在座（断线重连）
        gmk_presence_ping((int) $room['id'], $uid, gmk_role_of($room, $uid));
        gmk_ok(['room' => gmk_room_state($room, $uid), 'joined' => 'rejoin']);
    }

    $wantPlay = gmk_bool('play', true);
    $aiSide   = (int) $room['ai_side'];

    if ((int) $room['status'] === 2 || !$wantPlay || $aiSide >= 0) {
        if ((int) $room['allow_spectate'] !== 1) {
            gmk_err('该房间不允许观战', 403);
        }
        gmk_presence_ping((int) $room['id'], $uid, 0);
        gmk_ok(['room' => gmk_room_state($room, $uid), 'joined' => 'spectator']);
    }

    // 有空位就坐下
    $nick = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
    $upd  = [];
    if ((int) $room['black_id'] === 0) {
        $upd['black_id']   = $uid;
        $upd['black_name'] = $nick;
    } elseif ((int) $room['white_id'] === 0) {
        $upd['white_id']   = $uid;
        $upd['white_name'] = $nick;
    }

    if (!$upd) {
        if ((int) $room['allow_spectate'] !== 1) {
            gmk_err('房间已满', 403);
        }
        gmk_presence_ping((int) $room['id'], $uid, 0);
        gmk_ok(['room' => gmk_room_state($room, $uid), 'joined' => 'spectator']);
    }

    // 两个座位都有人 → 开局
    $blackId = $upd['black_id'] ?? (int) $room['black_id'];
    $whiteId = $upd['white_id'] ?? (int) $room['white_id'];
    if ($blackId > 0 && $whiteId > 0) {
        $upd['status']       = 1;
        $upd['turn']         = GMK_BLACK;
        $upd['turn_started'] = DB::now();
    }

    $room = gmk_apply_room_update($room, $upd);
    gmk_presence_ping((int) $room['id'], $uid, gmk_role_of($room, $uid));

    if ((int) $room['status'] === 1 && $blackId > 0 && $whiteId > 0) {
        gmk_log((int) $room['id'], 0, '系统', $nick . ' 加入对局，黑方先行', 1);
    }
    gmk_ok(['room' => gmk_room_state($room, $uid), 'joined' => 'player']);
}

/** 带乐观锁的房间更新。$changed 返回是否真的抢到了写入权 */
function gmk_apply_room_update(array $room, array $upd, &$changed = null)
{
    $upd['updated_at'] = DB::now();
    $sets = ['version = version + 1'];
    $bind = [];
    foreach ($upd as $k => $v) {
        $sets[] = DB::q($k) . ' = :' . $k;
        $bind[$k] = $v;
    }
    $bind['__id'] = (int) $room['id'];
    $bind['__v']  = (int) $room['version'];
    $n = DB::run(
        'UPDATE ' . DB::q('rooms') . ' SET ' . implode(', ', $sets) . ' WHERE id = :__id AND version = :__v',
        $bind
    )->rowCount();
    $changed = $n > 0;
    return gmk_room_by_id((int) $room['id']);
}

/* ------------------------------------------------------------------ 状态 / 长轮询 */

function gmk_room_bundle(array $room, $viewerId, $chatSince = 0, $includeChat = true)
{
    $bundle = [
        'room'   => gmk_room_state($room, $viewerId),
        'serverTime' => time() * 1000,
    ];
    if ($includeChat) {
        $rows = DB::all(
            'SELECT id, user_id, nickname, body, kind, created_at FROM ' . DB::q('chats')
            . ' WHERE room_id = ? AND id > ? ORDER BY id ASC LIMIT 60',
            [(int) $room['id'], (int) $chatSince]
        );
        $chat = [];
        foreach ($rows as $c) {
            $chat[] = [
                'id'     => (int) $c['id'],
                'userId' => (int) $c['user_id'],
                'name'   => $c['nickname'],
                'text'   => $c['body'],
                'kind'   => (int) $c['kind'],
                'at'     => strtotime($c['created_at']) * 1000,
            ];
        }
        $bundle['chat'] = $chat;
        $bundle['chatSeq'] = (int) DB::val(
            'SELECT COALESCE(MAX(id), 0) FROM ' . DB::q('chats') . ' WHERE room_id = ?',
            [(int) $room['id']],
            0
        );
        $bundle['spectators'] = gmk_presence_list((int) $room['id'], [
            (int) $room['black_id'], (int) $room['white_id'],
        ]);
    }
    return $bundle;
}

function api_room_state()
{
    $me   = gmk_current_user();
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间已经销毁了', 410, ['room_gone' => true]);
    }
    $room = gmk_room_tick($room);
    $uid  = $me ? (int) $me['id'] : 0;
    if ($uid > 0) {
        gmk_presence_ping((int) $room['id'], $uid, gmk_role_of($room, $uid));
    }
    $b = gmk_room_bundle($room, $uid, gmk_int('chat', 0));
    $b['shareUrl'] = gmk_share_url($room['code']);
    gmk_ok($b);
}

function api_room_poll()
{
    $me      = gmk_current_user();
    $code    = (string) gmk_param('code', '');
    $uid     = $me ? (int) $me['id'] : 0;
    $sinceV  = gmk_int('v', 0);
    $chatId  = gmk_int('chat', 0);
    $maxWait = gmk_clamp(gmk_int('timeout', (int) gmk_cfg('app.poll_timeout', 20)), 0, 60);

    // PHP 内置开发服务器是单进程的，长轮询会把整个站点堵死 → 自动退化为短轮询。
    // 生产环境（Apache / Nginx + PHP-FPM）才会真正挂起等待。
    if (PHP_SAPI === 'cli-server' && $maxWait > 1) {
        $maxWait = 1;
    }

    $room = gmk_room_by_code($code);
    if (!$room) {
        gmk_err('房间已经销毁了', 410, ['room_gone' => true]);
    }

    // 长轮询：挂起直到有变化或超时。全程不持有 session 锁（本系统不用 PHP session）。
    @set_time_limit($maxWait + 10);
    $deadline = microtime(true) + $maxWait;
    $changed  = false;
    $roomId   = (int) $room['id'];
    $lastPing = 0;

    // 检查间隔决定「对手落子 → 我看到」的延迟下限，默认 120ms
    $interval = gmk_clamp((int) gmk_cfg('app.poll_interval_ms', 120), 30, 1000) * 1000; // 微秒
    $lastSweep = 0;

    while (true) {
        if ($uid > 0 && microtime(true) - $lastPing > 5) {
            gmk_presence_ping($roomId, $uid, gmk_role_of($room, $uid));
            $lastPing = microtime(true);
        }
        // 闲置关闭 / 落子超时 / 掉线判负 统一走 tick。
        // 掉线判负要查 presence，稍重，每 3 秒扫一次就够。
        $sweep = microtime(true) - $lastSweep > 3;
        if ($sweep) {
            $lastSweep = microtime(true);
        }
        $room = gmk_room_tick($room, $sweep);
        $maxChat = (int) DB::val(
            'SELECT COALESCE(MAX(id), 0) FROM ' . DB::q('chats') . ' WHERE room_id = ?',
            [$roomId],
            0
        );
        if ((int) $room['version'] > $sinceV || $maxChat > $chatId) {
            $changed = true;
            break;
        }
        if (microtime(true) >= $deadline) {
            break;
        }
        usleep($interval);
        if (connection_aborted()) {
            return;
        }
    }

    // 房间可能在轮询期间被销毁了（比如对手开了新局）
    if (!gmk_room_by_id($roomId)) {
        gmk_err('房间已经销毁了', 410, ['room_gone' => true]);
    }

    $b = gmk_room_bundle($room, $uid, $chatId);
    $b['changed'] = $changed;
    gmk_ok($b);
}

/* ------------------------------------------------------------------ 落子 */

function api_room_place()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在或已解散', 404);
    }
    $room = gmk_room_tick($room);
    if ((int) $room['status'] === 2) {
        gmk_err('本局已经结束', 409, ['room' => gmk_room_state($room, $uid)]);
    }
    if ((int) $room['status'] !== 1) {
        gmk_err('还没开始，等待对手加入', 409, ['room' => gmk_room_state($room, $uid)]);
    }

    $n      = (int) $room['board_size'];
    $game   = gmk_room_game($room);
    $mySide = gmk_my_side($room, $uid);
    $turn   = (int) $room['turn'];
    $aiSide = (int) $room['ai_side'];
    $asAi   = gmk_bool('ai', false);

    // 走法：五子棋/围棋是 [x,y]（围棋 x=-1 表示弃一手），象棋是 [fx,fy,tx,ty]
    $move = gmk_param('move');
    if (!is_array($move)) {
        $move = [gmk_int('x', -1), gmk_int('y', -1)];
    }
    $move = array_map('intval', array_slice($move, 0, 4));

    if ($mySide < 0) {
        gmk_err('观战者不能落子', 403);
    }
    if ($turn === $aiSide) {
        // 轮到 AI：由客户端引擎算好后提交（仅限本房间的玩家）
        if (!$asAi) {
            gmk_err('还没轮到你', 409, ['room' => gmk_room_state($room, $uid)]);
        }
    } else {
        if ($mySide !== $turn) {
            gmk_err('还没轮到你', 409, ['room' => gmk_room_state($room, $uid)]);
        }
        if ($asAi) {
            gmk_err('参数错误');
        }
    }

    // 重放历史 → 校验这一步 → 得到新局面
    $moves = gmk_moves_decode($room);
    $ctx   = gmk_game_replay($game, $n, $moves);
    $res   = gmk_game_apply($game, $ctx, $move, $turn);
    if (empty($res['ok'])) {
        gmk_err($res['error'] ?: '这一步走不了', 409, ['room' => gmk_room_state($room, $uid)]);
    }
    $ctx    = $res['ctx'];
    $moves  = $ctx['moves'];
    $result = gmk_game_result($game, $ctx);

    // 只写「落子」本身；胜负结算交给 gmk_finish（它会再写 status/winner 并计分）
    $upd = [
        'moves'        => json_encode($moves),
        'move_count'   => count($moves),
        'turn'         => $turn === GMK_BLACK ? GMK_WHITE : GMK_BLACK,
        'turn_started' => DB::now(),
        'undo_req'     => null,
    ];

    $ok = false;
    $room = gmk_apply_room_update($room, $upd, $ok);
    if (!$ok) {
        gmk_err('棋盘已更新，请重试', 409, ['room' => gmk_room_state($room, $uid), 'conflict' => true]);
    }

    if ($result !== null) {
        $reason   = 'draw';
        $winCells = null;
        $fresh    = gmk_room_by_id((int) $room['id']);

        if ($game === 'gomoku') {
            if ($result === GMK_DRAW) {
                $reason = 'draw';
            } else {
                $last = end($moves);
                $lastPlayer = (count($moves) - 1) % 2;
                $winCells = gmk_win_line($ctx['board'], (int) $last[0], (int) $last[1], $lastPlayer, $n);
                $reason = 'five';
            }
        } elseif ($game === 'go') {
            $s = gmk_go_score($ctx);
            $reason = $result === GMK_DRAW ? 'draw' : 'score';
            gmk_log((int) $room['id'], 0, '系统',
                '双方连续弃手，数子终局：黑 ' . $s['scoreB'] . ' 目 · 白 ' . $s['scoreW'] . ' 目（含贴目 ' . $s['komi'] . '）', 1);
        } elseif ($game === 'chess') {
            $loser = $result === 0 ? 1 : 0;
            $reason = gmk_chess_in_check($ctx['board'], $loser) ? 'mate' : 'stale';
            gmk_log((int) $room['id'], 0, '系统', $reason === 'mate' ? '将死！' : '困毙，无子可动！', 1);
        }
        gmk_finish($fresh, $result, $reason, $winCells);
        $room = gmk_room_by_id((int) $room['id']);
    }

    gmk_presence_ping((int) $room['id'], $uid, gmk_role_of($room, $uid));
    gmk_ok(['room' => gmk_room_state($room, $uid)]);
}

/* ------------------------------------------------------------------ 认输 / 悔棋 / 重开 */

function api_room_resign()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在', 404);
    }
    $side = gmk_my_side($room, $uid);
    if ($side < 0) {
        gmk_err('你不是本局玩家', 403);
    }
    if ((int) $room['status'] !== 1) {
        gmk_err('本局已经结束');
    }
    $winner = $side === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
    $name   = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
    gmk_finish($room, $winner, 'resign');
    gmk_log((int) $room['id'], 0, '系统', $name . ' 认输，' . ($winner === GMK_BLACK ? '黑方' : '白方') . '胜', 1);
    gmk_ok(['room' => gmk_room_state(gmk_room_by_id((int) $room['id']), $uid)]);
}

function api_room_undo_request()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在', 404);
    }
    $side = gmk_my_side($room, $uid);
    if ($side < 0) {
        gmk_err('你不是本局玩家', 403);
    }
    if ((int) $room['status'] !== 1) {
        gmk_err('本局已经结束');
    }
    $plies = gmk_clamp(gmk_int('plies', 2), 1, 4);
    if ((int) $room['move_count'] < $plies) {
        gmk_err('没有可以悔的棋了');
    }
    if ((int) $room['ai_side'] >= 0) {
        // 人机对局直接悔棋，不需要对手同意
        $room = gmk_undo_apply($room, $plies);
        gmk_log((int) $room['id'], 0, '系统', '悔棋 ' . $plies . ' 手', 1);
        gmk_ok(['room' => gmk_room_state($room, $uid)]);
    }

    $name = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
    $upd  = ['undo_req' => json_encode(['by' => $uid, 'name' => $name, 'plies' => $plies, 'at' => time()])];
    $room = gmk_apply_room_update($room, $upd);
    gmk_log((int) $room['id'], 0, '系统', $name . ' 请求悔棋 ' . $plies . ' 手，等待对方同意', 1);
    gmk_ok(['room' => gmk_room_state($room, $uid)]);
}

function gmk_undo_apply(array $room, $plies)
{
    $moves = gmk_moves_decode($room);
    $plies = min($plies, count($moves));
    $moves = array_slice($moves, 0, count($moves) - $plies);
    $turn  = (count($moves) % 2 === 0) ? GMK_BLACK : GMK_WHITE;
    return gmk_apply_room_update($room, [
        'moves'        => json_encode(array_values($moves)),
        'move_count'   => count($moves),
        'turn'         => $turn,
        'turn_started' => DB::now(),
        'undo_req'     => null,
    ]);
}

function api_room_undo_respond()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在', 404);
    }
    if (gmk_my_side($room, $uid) < 0) {
        gmk_err('你不是本局玩家', 403);
    }
    $req = json_decode($room['undo_req'] ?? '', true);
    if (!is_array($req) || empty($req['by'])) {
        gmk_err('当前没有悔棋请求');
    }
    if ((int) $req['by'] === $uid) {
        gmk_err('不能自己同意自己');
    }
    $accept = gmk_bool('accept', false);
    $name   = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);

    if ($accept) {
        $room = gmk_undo_apply($room, (int) $req['plies']);
        gmk_log((int) $room['id'], 0, '系统', $name . ' 同意了悔棋', 1);
    } else {
        $room = gmk_apply_room_update($room, ['undo_req' => null]);
        gmk_log((int) $room['id'], 0, '系统', $name . ' 拒绝了悔棋', 1);
    }
    gmk_ok(['room' => gmk_room_state($room, $uid)]);
}

function api_room_restart()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在', 404);
    }
    if (gmk_my_side($room, $uid) < 0) {
        gmk_err('只有本局玩家可以重开', 403);
    }
    $swap = gmk_bool('swap', true);

    $upd = [
        'moves'        => '[]',
        'move_count'   => 0,
        'turn'         => GMK_BLACK,
        'winner'       => -1,
        'win_reason'   => '',
        'win_cells'    => '',
        'undo_req'     => null,
        'finished_at'  => null,
        'turn_started' => DB::now(),
    ];

    $aiSide  = (int) $room['ai_side'];
    $hasBoth = (int) $room['black_id'] > 0 && (int) $room['white_id'] > 0;

    if ($swap) {
        $upd['black_id']   = (int) $room['white_id'];
        $upd['white_id']   = (int) $room['black_id'];
        $upd['black_name'] = $room['white_name'];
        $upd['white_name'] = $room['black_name'];
        if ($aiSide >= 0) {
            $upd['ai_side'] = $aiSide === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
        }
    }

    $upd['status'] = ($hasBoth || $aiSide >= 0) ? 1 : 0;
    $room = gmk_apply_room_update($room, $upd);
    gmk_log((int) $room['id'], 0, '系统', '新的一局开始' . ($swap ? '（已交换黑白）' : ''), 1);
    gmk_ok(['room' => gmk_room_state($room, $uid)]);
}

/**
 * 离开房间：
 *  - 对局进行中 → 立刻判对方胜（这局就结束了，房间随之关闭）
 *  - 等待中且没别人了 → 直接销毁房间
 */
function api_room_leave()
{
    $me   = gmk_current_user();
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_ok(['destroyed' => true, 'finished' => false]);
    }
    $uid  = $me ? (int) $me['id'] : 0;
    $rid  = (int) $room['id'];
    $side = $uid > 0 ? gmk_my_side($room, $uid) : -1;

    if ($uid > 0) {
        DB::delete('presence', ['room_id' => $rid, 'user_id' => $uid]);
    }

    // 对局进行中：走人就判负
    if ((int) $room['status'] === 1 && $side >= 0) {
        $winner = $side === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
        $name   = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
        gmk_finish($room, $winner, 'abandon');
        gmk_log($rid, 0, '系统', $name . ' 离开了对局，判负', 1);
        gmk_ok(['destroyed' => false, 'finished' => true]);
    }

    // 等待中：没别人了就直接销毁
    if ((int) $room['status'] === 0 && gmk_room_empty($rid, 5)) {
        gmk_destroy_room($rid);
        gmk_ok(['destroyed' => true, 'finished' => false]);
    }

    gmk_ok(['destroyed' => false, 'finished' => false]);
}

/** 对手掉线超时后，另一方可以判胜 */
function api_room_claim_win()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在', 404);
    }
    if ((int) $room['status'] !== 1) {
        gmk_err('本局没有在进行中');
    }
    $mySide = gmk_my_side($room, $uid);
    if ($mySide < 0) {
        gmk_err('你不是本局玩家', 403);
    }
    if ((int) $room['ai_side'] >= 0) {
        gmk_err('人机对局不能这样判胜');
    }
    $oppId = $mySide === GMK_BLACK ? (int) $room['white_id'] : (int) $room['black_id'];
    if ($oppId <= 0) {
        gmk_err('对手席位是空的');
    }
    $p = DB::one(
        'SELECT last_seen FROM ' . DB::q('presence') . ' WHERE room_id = ? AND user_id = ?',
        [(int) $room['id'], $oppId]
    );
    $online = $p && strtotime($p['last_seen']) > time() - 60;
    if ($online) {
        gmk_err('对手还在线，不能判胜');
    }
    $winner = $mySide;
    gmk_finish($room, $winner, 'abandon');
    gmk_log((int) $room['id'], 0, '系统', '对手掉线超过 60 秒，判负', 1);
    gmk_ok(['room' => gmk_room_state(gmk_room_by_id((int) $room['id']), $uid)]);
}

/* ------------------------------------------------------------------ 聊天 */

function api_room_chat()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('房间不存在', 404);
    }
    $text = (string) gmk_param('text', '');
    $text = trim($text);
    if ($text === '') {
        gmk_err('说点什么吧');
    }
    if (mb_strlen($text) > 120) {
        $text = mb_substr($text, 0, 120);
    }
    // 简单限流：3 秒内最多 3 条
    $recent = (int) DB::val(
        'SELECT COUNT(*) FROM ' . DB::q('chats') . ' WHERE room_id = ? AND user_id = ? AND created_at > ?',
        [(int) $room['id'], $uid, gmk_ago(3)],
        0
    );
    if ($recent >= 3) {
        gmk_err('发言太快啦，歇一会儿');
    }
    $nick = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
    $id   = gmk_log((int) $room['id'], $uid, $nick, $text, 0);
    gmk_presence_ping((int) $room['id'], $uid, gmk_role_of($room, $uid));
    gmk_ok(['id' => $id]);
}

/* ------------------------------------------------------------------ 快速匹配 */

function api_room_quick()
{
    $me  = gmk_ensure_user();
    $uid = (int) $me['id'];
    $game = gmk_game_valid(gmk_param('game', 'gomoku'));

    // 找一间同一游戏、公开、等待中、只有一个人类座位的房间
    $room = DB::one(
        'SELECT * FROM ' . DB::q('rooms') . ' WHERE game = ? AND is_public = 1 AND status = 0 AND ai_side < 0'
        . ' AND ((black_id > 0 AND white_id = 0) OR (black_id = 0 AND white_id > 0))'
        . ' AND black_id <> ? AND white_id <> ? ORDER BY updated_at DESC LIMIT 1',
        [$game, $uid, $uid]
    );

    if ($room) {
        $nick = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
        $upd  = [];
        if ((int) $room['black_id'] === 0) {
            $upd['black_id'] = $uid;
            $upd['black_name'] = $nick;
        } else {
            $upd['white_id'] = $uid;
            $upd['white_name'] = $nick;
        }
        $upd['status']       = 1;
        $upd['turn']         = GMK_BLACK;
        $upd['turn_started'] = DB::now();
        $room = gmk_apply_room_update($room, $upd);
        gmk_presence_ping((int) $room['id'], $uid, gmk_role_of($room, $uid));
        gmk_log((int) $room['id'], 0, '系统', $nick . ' 加入对局', 1);
        $b = gmk_room_bundle($room, $uid, 0);
        $b['matched'] = true;
        $b['url'] = gmk_share_url($room['code']);
        gmk_ok($b);
    }

    // 没有可匹配的 → 自己开一间等对手
    $nick = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
    $room = gmk_spawn_room([
        'game'           => $game,
        'title'          => $nick . ' 的' . gmk_game_meta($game)['short'] . '棋局',
        'host_id'        => $uid,
        'black_id'       => $uid,
        'black_name'     => $nick,
        'ai_side'        => -1,
        'is_public'      => true,
        'allow_spectate' => gmk_cfg('app.spectate_enabled', true),
        'time_limit'     => (int) gmk_cfg('app.time_limit', 0),
    ]);
    gmk_presence_ping((int) $room['id'], $uid, 1);
    gmk_log((int) $room['id'], 0, '系统', '已创建房间，等待对手加入…', 1);
    $b = gmk_room_bundle($room, $uid, 0);
    $b['matched'] = false;
    $b['url'] = gmk_share_url($room['code']);
    gmk_ok($b);
}

/* ------------------------------------------------------------------ 再来一局 */

/**
 * 「再来一局」= 开一间**全新**的房间（旧房间不复活）。
 *  - 人机对局：自己开一间，AI 换边
 *  - 玩家对局：把原对手一起带过去，双方换色；
 *    新房间号写在旧房间的 rematch_code 上，对方轮询到就会自动跟过来
 */
function api_room_rematch()
{
    $me   = gmk_ensure_user();
    $uid  = (int) $me['id'];
    $room = gmk_room_by_code(gmk_param('code', ''));
    if (!$room) {
        gmk_err('原房间已经销毁了，请重新开一局', 410, ['room_gone' => true]);
    }
    $side = gmk_my_side($room, $uid);
    if ($side < 0) {
        gmk_err('你不是本局玩家', 403);
    }
    // 对方已经开好新房 → 直接跟过去
    if (!empty($room['rematch_code'])) {
        gmk_ok([
            'code'   => $room['rematch_code'],
            'url'    => gmk_share_url($room['rematch_code']),
            'follow' => true,
        ]);
    }

    $common = [
        'game'           => gmk_room_game($room),
        'board_size'     => (int) $room['board_size'],
        'title'          => $room['title'],
        'is_public'      => (int) $room['is_public'] === 1,
        'allow_spectate' => (int) $room['allow_spectate'] === 1,
        'time_limit'     => (int) $room['time_limit'],
        'ai_level'       => (int) $room['ai_level'],
    ];

    /* ---- 人机：自己开一间 ---- */
    if ((int) $room['ai_side'] >= 0) {
        $newAiSide = (int) $room['ai_side'] === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
        $mySide    = $newAiSide === GMK_BLACK ? GMK_WHITE : GMK_BLACK;
        $nick      = $me['nickname'] !== '' ? $me['nickname'] : ('玩家' . $uid);
        $new = gmk_spawn_room(array_merge($common, [
            'host_id'    => $uid,
            'ai_side'    => $newAiSide,
            'black_id'   => $mySide === GMK_BLACK ? $uid : 0,
            'white_id'   => $mySide === GMK_WHITE ? $uid : 0,
            'black_name' => $mySide === GMK_BLACK ? $nick : '',
            'white_name' => $mySide === GMK_WHITE ? $nick : '',
        ]));
        gmk_log((int) $new['id'], 0, '系统', '新的一局开始，AI 已换边', 1);
        gmk_ok(['code' => $new['code'], 'url' => gmk_share_url($new['code']), 'follow' => false]);
    }

    /* ---- 人人：带着对手一起换房 ---- */
    if ((int) $room['black_id'] <= 0 || (int) $room['white_id'] <= 0) {
        gmk_err('对手已经离开了，请重新开一局');
    }
    $newBlackId   = (int) $room['white_id'];     // 换色
    $newWhiteId   = (int) $room['black_id'];
    $newBlackName = $room['white_name'];
    $newWhiteName = $room['black_name'];

    $new = gmk_spawn_room(array_merge($common, [
        'host_id'    => $uid,
        'ai_side'    => -1,
        'black_id'   => $newBlackId,
        'white_id'   => $newWhiteId,
        'black_name' => $newBlackName,
        'white_name' => $newWhiteName,
    ]));
    gmk_log((int) $new['id'], 0, '系统', '新的一局开始（已交换黑白）', 1);

    // 在旧房间上留个路标（带条件更新，防止两边同时点导致开出两间）
    $n = DB::run(
        'UPDATE ' . DB::q('rooms') . ' SET rematch_code = :c, rematch_at = :t, version = version + 1, updated_at = :t2'
        . ' WHERE id = :id AND (rematch_code IS NULL OR rematch_code = :empty)',
        ['c' => $new['code'], 't' => DB::now(), 't2' => DB::now(), 'id' => (int) $room['id'], 'empty' => '']
    )->rowCount();

    if ($n === 0) {
        // 对方抢先开好了：把多出来的这间销毁，跟着对方走
        $cur = gmk_room_by_id((int) $room['id']);
        gmk_destroy_room((int) $new['id']);
        gmk_ok([
            'code'   => $cur['rematch_code'],
            'url'    => gmk_share_url($cur['rematch_code']),
            'follow' => true,
        ]);
    }

    gmk_ok(['code' => $new['code'], 'url' => gmk_share_url($new['code']), 'follow' => false]);
}
