<?php
/**
 * 账号相关接口：注册 / 登录 / 登出 / 资料 / 我的战绩。
 * 支持「游客直接开打」——注册或登录时会把游客的战绩与座位并入账号。
 */

function gmk_valid_username($s)
{
    return is_string($s) && preg_match('/^[A-Za-z0-9_]{3,20}$/', $s) === 1;
}

function gmk_valid_nickname($s)
{
    $s = trim((string) $s);
    $len = mb_strlen($s);
    return $len >= 1 && $len <= 16;
}

/** 把游客的数据并进正式账号 */
function gmk_merge_guest_into($guestId, $userId)
{
    $guestId = (int) $guestId;
    $userId  = (int) $userId;
    if ($guestId <= 0 || $userId <= 0 || $guestId === $userId) {
        return;
    }
    $g = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ? AND is_guest = 1', [$guestId]);
    if (!$g) {
        return;
    }
    $u = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$userId]);
    if (!$u) {
        return;
    }

    DB::run(
        'UPDATE ' . DB::q('users') . ' SET wins = wins + ?, losses = losses + ?, draws = draws + ?,'
        . ' ai_wins = ai_wins + ?, ai_losses = ai_losses + ?, games = games + ?, best_streak = ? WHERE id = ?',
        [
            (int) $g['wins'], (int) $g['losses'], (int) $g['draws'],
            (int) $g['ai_wins'], (int) $g['ai_losses'], (int) $g['games'],
            max((int) $u['best_streak'], (int) $g['best_streak']), $userId,
        ]
    );

    // 账号自己还没打过人人对战的话，把游客的积分也接过来，别白打
    if ((int) $u['games'] === 0 && (int) $g['games'] > 0 && (int) $g['rating'] !== 1200) {
        DB::run('UPDATE ' . DB::q('users') . ' SET rating = ? WHERE id = ?', [(int) $g['rating'], $userId]);
    }

    // 座位 / 历史记录改挂到账号上
    foreach (['black_id', 'white_id', 'host_id'] as $col) {
        DB::run('UPDATE ' . DB::q('rooms') . ' SET ' . DB::q($col) . ' = ? WHERE ' . DB::q($col) . ' = ?', [$userId, $guestId]);
    }
    foreach (['black_id', 'white_id'] as $col) {
        DB::run('UPDATE ' . DB::q('matches') . ' SET ' . DB::q($col) . ' = ? WHERE ' . DB::q($col) . ' = ?', [$userId, $guestId]);
    }
    DB::run('UPDATE ' . DB::q('chats') . ' SET user_id = ? WHERE user_id = ?', [$userId, $guestId]);
    DB::run('UPDATE ' . DB::q('presence') . ' SET user_id = ? WHERE user_id = ?', [$userId, $guestId]);
    DB::delete('users', ['id' => $guestId]);
}

function gmk_start_session($userId)
{
    $token = gmk_token(64);
    DB::insert('sessions', [
        'token'      => $token,
        'user_id'    => (int) $userId,
        'ip'         => gmk_client_ip(),
        'ua'         => mb_substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 160),
        'created_at' => DB::now(),
        'expires_at' => date('Y-m-d H:i:s', time() + GMK_COOKIE_DAYS * 86400),
    ]);
    gmk_setcookie(GMK_COOKIE_AUTH, $token);
    gmk_delcookie(GMK_COOKIE_GUEST);
    return $token;
}

/* ------------------------------------------------------------------ */

function api_auth_register()
{
    $username = (string) gmk_param('username', '');
    $password = (string) gmk_param('password', '');
    $nickname = trim((string) gmk_param('nickname', ''));

    if (!gmk_valid_username($username)) {
        gmk_err('用户名需为 3~20 位字母、数字或下划线');
    }
    if (strlen($password) < 6) {
        gmk_err('密码至少 6 位');
    }
    if ($nickname === '') {
        $nickname = $username;
    }
    if (!gmk_valid_nickname($nickname)) {
        gmk_err('昵称需为 1~16 个字符');
    }
    if (DB::one('SELECT id FROM ' . DB::q('users') . ' WHERE username = ?', [$username])) {
        gmk_err('该用户名已被注册');
    }

    $prev = gmk_current_user();
    $id = DB::insert('users', [
        'username'      => $username,
        'password_hash' => password_hash($password, PASSWORD_DEFAULT),
        'nickname'      => $nickname,
        'is_guest'      => 0,
        'rating'        => 1200,
        'created_at'    => DB::now(),
        'last_seen'     => DB::now(),
    ]);
    if ($prev && !empty($prev['is_guest'])) {
        gmk_merge_guest_into((int) $prev['id'], $id);
    }
    gmk_start_session($id);
    $u = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$id]);
    gmk_ok(['user' => gmk_self_user($u)]);
}

function api_auth_login()
{
    $username = (string) gmk_param('username', '');
    $password = (string) gmk_param('password', '');
    if ($username === '' || $password === '') {
        gmk_err('请输入用户名和密码');
    }
    $u = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE username = ?', [$username]);
    if (!$u || empty($u['password_hash']) || !password_verify($password, $u['password_hash'])) {
        usleep(300000);
        gmk_err('用户名或密码不正确');
    }
    $prev = gmk_current_user();
    if ($prev && !empty($prev['is_guest']) && (int) $prev['id'] !== (int) $u['id']) {
        gmk_merge_guest_into((int) $prev['id'], (int) $u['id']);
    }
    gmk_start_session((int) $u['id']);
    $u = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$u['id']]);
    gmk_ok(['user' => gmk_self_user($u)]);
}

function api_auth_logout()
{
    $tok = $_COOKIE[GMK_COOKIE_AUTH] ?? '';
    if ($tok !== '') {
        DB::delete('sessions', ['token' => $tok]);
    }
    gmk_delcookie(GMK_COOKIE_AUTH);
    gmk_ok(['user' => null]);
}

function api_auth_me()
{
    $u = gmk_current_user();
    if (!$u) {
        gmk_ok(['user' => null, 'guestEnabled' => gmk_cfg('app.guest_enabled', true)]);
    }
    gmk_ok([
        'user'         => gmk_self_user($u),
        'guestEnabled' => gmk_cfg('app.guest_enabled', true),
    ]);
}

function api_auth_guest()
{
    if (!gmk_cfg('app.guest_enabled', true)) {
        gmk_err('本站已关闭游客模式，请先注册登录', 401, ['need_login' => true]);
    }
    $u = gmk_current_user();
    if (!$u) {
        $u = gmk_create_guest();
    }
    gmk_ok(['user' => gmk_self_user($u)]);
}

function api_auth_update_profile()
{
    $u = gmk_current_user();
    if (!$u) {
        gmk_err('请先登录', 401, ['need_login' => true]);
    }
    $nickname = trim((string) gmk_param('nickname', ''));
    if (!gmk_valid_nickname($nickname)) {
        gmk_err('昵称需为 1~16 个字符');
    }
    DB::update('users', ['id' => $u['id']], ['nickname' => $nickname]);
    $u['nickname'] = $nickname;

    // 同步正在进行的对局里的显示名
    foreach (['black', 'white'] as $side) {
        DB::run(
            'UPDATE ' . DB::q('rooms') . ' SET ' . DB::q($side . '_name') . ' = ?, version = version + 1'
            . ' WHERE ' . DB::q($side . '_id') . ' = ? AND status < 2',
            [$nickname, (int) $u['id']]
        );
    }
    gmk_ok(['user' => gmk_self_user($u)]);
}

function api_auth_my_games()
{
    $u = gmk_current_user();
    if (!$u) {
        gmk_ok(['games' => []]);
    }
    $id   = (int) $u['id'];
    $rows = DB::all(
        'SELECT * FROM ' . DB::q('matches') . ' WHERE black_id = ? OR white_id = ? ORDER BY id DESC LIMIT 20',
        [$id, $id]
    );
    $out = [];
    foreach ($rows as $m) {
        $mySide = (int) $m['black_id'] === $id ? 0 : 1;
        $res = (int) $m['winner'] === 2 ? 'draw' : ((int) $m['winner'] === $mySide ? 'win' : 'loss');
        $out[] = [
            'id'        => (int) $m['id'],
            'roomId'    => (int) $m['room_id'],
            'opponent'  => $mySide === 0 ? ($m['white_name'] ?: '对手') : ($m['black_name'] ?: '对手'),
            'mySide'    => $mySide,
            'result'    => $res,
            'reason'    => $m['reason'],
            'moves'     => (int) $m['move_count'],
            'vsAi'      => (int) $m['vs_ai'] === 1,
            'aiLevel'   => (int) $m['ai_level'],
            'duration'  => (int) $m['duration'],
            'createdAt' => strtotime($m['created_at']) * 1000,
        ];
    }
    gmk_ok(['games' => $out]);
}

function api_auth_leaderboard()
{
    // 只统计正式账号的人人对战成绩；积分优先，其次胜场，再按胜率
    $rows = DB::all(
        'SELECT * FROM ' . DB::q('users') . ' WHERE is_guest = 0 AND games > 0'
        . ' ORDER BY rating DESC, wins DESC, (wins / games) DESC LIMIT 30'
    );
    $out = [];
    foreach ($rows as $i => $u) {
        $p = gmk_public_user($u);
        $p['rank'] = $i + 1;
        $out[] = $p;
    }
    $total = (int) DB::val(
        'SELECT COUNT(*) FROM ' . DB::q('users') . ' WHERE is_guest = 0 AND games > 0',
        [],
        0
    );
    gmk_ok(['list' => $out, 'total' => $total]);
}
