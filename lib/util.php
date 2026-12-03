<?php
/**
 * 通用工具：JSON 输出、请求参数、身份识别（账号 / 游客）、统计计算。
 * 刻意不用 PHP session —— 长轮询会长时间挂起，session 锁会把整个站点卡死。
 * 身份统一走数据库 + 双 Cookie（登录令牌 / 游客令牌）。
 */

const GMK_COOKIE_AUTH  = 'gmk_tok';
const GMK_COOKIE_GUEST = 'gmk_guest';
const GMK_COOKIE_DAYS  = 30;

function gmk_cfg($path = null, $default = null)
{
    $cfg = $GLOBALS['GMK_CFG'];
    if ($path === null) {
        return $cfg;
    }
    $cur = $cfg;
    foreach (explode('.', $path) as $seg) {
        if (!is_array($cur) || !array_key_exists($seg, $cur)) {
            return $default;
        }
        $cur = $cur[$seg];
    }
    return $cur;
}

/* ------------------------------------------------------------------ 输出 */

function gmk_json($data, $code = 200)
{
    while (ob_get_level() > 0) { ob_end_clean(); }
    if (!headers_sent()) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, no-cache, must-revalidate');
        header('X-Accel-Buffering: no');
        http_response_code($code);
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function gmk_ok($data = [])
{
    gmk_json(array_merge(['ok' => true], is_array($data) ? $data : ['data' => $data]));
}

function gmk_err($msg, $code = 400, $extra = [])
{
    gmk_json(array_merge(['ok' => false, 'error' => $msg, 'code' => $code], $extra), $code >= 400 && $code < 600 ? 200 : $code);
}

/* ------------------------------------------------------------------ 请求 */

function gmk_body()
{
    static $body = null;
    if ($body !== null) {
        return $body;
    }
    $body = $_POST;
    $raw  = file_get_contents('php://input');
    if ($raw !== '' && $raw !== false) {
        $j = json_decode($raw, true);
        if (is_array($j)) {
            $body = array_merge($body, $j);
        }
    }
    return $body;
}

function gmk_param($key, $default = null)
{
    $b = gmk_body();
    if (array_key_exists($key, $b)) {
        return is_string($b[$key]) ? trim($b[$key]) : $b[$key];
    }
    if (array_key_exists($key, $_GET)) {
        return is_string($_GET[$key]) ? trim($_GET[$key]) : $_GET[$key];
    }
    return $default;
}

function gmk_int($key, $default = 0)
{
    $v = gmk_param($key, $default);
    return is_numeric($v) ? (int) $v : $default;
}

function gmk_bool($key, $default = false)
{
    $v = gmk_param($key, $default);
    if (is_bool($v)) return $v;
    return in_array((string) $v, ['1', 'true', 'yes', 'on'], true);
}

function gmk_client_ip()
{
    foreach (['HTTP_X_FORWARDED_FOR', 'REMOTE_ADDR'] as $k) {
        if (!empty($_SERVER[$k])) {
            $ip = explode(',', $_SERVER[$k])[0];
            return substr(trim($ip), 0, 45);
        }
    }
    return '';
}

function gmk_token($len = 32)
{
    try {
        $raw = random_bytes((int) ceil($len / 2));
    } catch (Throwable $e) {
        $raw = pack('N*', mt_rand(), mt_rand(), mt_rand(), mt_rand());
    }
    return substr(bin2hex($raw), 0, $len);
}

function gmk_setcookie($name, $value, $days = GMK_COOKIE_DAYS)
{
    if (headers_sent()) {
        return;
    }
    $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
    setcookie($name, $value, [
        'expires'  => time() + $days * 86400,
        'path'     => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure'   => $secure,
    ]);
    $_COOKIE[$name] = $value;
}

function gmk_delcookie($name)
{
    if (!headers_sent()) {
        setcookie($name, '', ['expires' => time() - 3600, 'path' => '/']);
    }
    unset($_COOKIE[$name]);
}

/* ------------------------------------------------------------------ 身份 */

/** 当前身份（不创建）。返回用户数组或 null */
function gmk_current_user($refresh = false)
{
    static $cached = false;
    static $user   = null;
    if ($cached && !$refresh) {
        return $user;
    }
    $cached = true;
    $user   = null;

    $tok = $_COOKIE[GMK_COOKIE_AUTH] ?? '';
    if ($tok !== '' && preg_match('/^[0-9a-f]{32,64}$/', $tok)) {
        $s = DB::one('SELECT * FROM ' . DB::q('sessions') . ' WHERE token = ? AND expires_at > ?', [$tok, DB::now()]);
        if ($s) {
            $u = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$s['user_id']]);
            if ($u) {
                $user = $u;
                gmk_touch($u['id']);
                return $user;
            }
        } else {
            gmk_delcookie(GMK_COOKIE_AUTH);
        }
    }

    $g = $_COOKIE[GMK_COOKIE_GUEST] ?? '';
    if ($g !== '' && preg_match('/^[0-9a-f]{32}$/', $g)) {
        $u = DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE guest_token = ? AND is_guest = 1', [$g]);
        if ($u) {
            $user = $u;
            gmk_touch($u['id']);
        }
    }
    return $user;
}

/** 当前身份，没有就自动建一个游客 */
function gmk_ensure_user()
{
    $u = gmk_current_user();
    if ($u) {
        return $u;
    }
    if (!gmk_cfg('app.guest_enabled', true)) {
        gmk_err('请先登录后再操作', 401, ['need_login' => true]);
    }
    return gmk_create_guest();
}

function gmk_create_guest()
{
    $token = gmk_token(32);
    $id    = DB::insert('users', [
        'username'    => null,
        'nickname'    => '游客' . strtoupper(substr($token, 0, 4)),
        'is_guest'    => 1,
        'guest_token' => $token,
        'rating'      => 1200,
        'created_at'  => DB::now(),
        'last_seen'   => DB::now(),
    ]);
    gmk_setcookie(GMK_COOKIE_GUEST, $token);
    return DB::one('SELECT * FROM ' . DB::q('users') . ' WHERE id = ?', [$id]);
}

function gmk_touch($userId)
{
    static $done = [];
    if (isset($done[$userId])) {
        return;
    }
    $done[$userId] = true;
    // 最多 30 秒写一次，避免长轮询把库写爆
    try {
        DB::run(
            'UPDATE ' . DB::q('users') . ' SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen < ?)',
            [DB::now(), $userId, date('Y-m-d H:i:s', time() - 30)]
        );
    } catch (Throwable $e) { /* 忽略 */ }
}

function gmk_require_login()
{
    $u = gmk_current_user();
    if (!$u || !empty($u['is_guest'])) {
        gmk_err('请先登录账号', 401, ['need_login' => true]);
    }
    return $u;
}

function gmk_is_guest($u)
{
    return !$u || !empty($u['is_guest']);
}

/** 对外公开的用户信息（绝不包含密码哈希 / 令牌） */
function gmk_public_user($u)
{
    if (!$u) {
        return null;
    }
    $games = (int) $u['wins'] + (int) $u['losses'] + (int) $u['draws'];
    $aiG   = (int) $u['ai_wins'] + (int) $u['ai_losses'];
    return [
        'id'        => (int) $u['id'],
        'name'      => $u['nickname'] !== '' ? $u['nickname'] : ('玩家' . $u['id']),
        'username'  => $u['username'],
        'guest'     => !empty($u['is_guest']),
        'rating'    => (int) $u['rating'],
        'wins'      => (int) $u['wins'],
        'losses'    => (int) $u['losses'],
        'draws'     => (int) $u['draws'],
        'games'     => $games,
        'winRate'   => $games > 0 ? round($u['wins'] / $games, 4) : 0,
        'aiWins'    => (int) $u['ai_wins'],
        'aiLosses'  => (int) $u['ai_losses'],
        'aiGames'   => $aiG,
        'aiWinRate' => $aiG > 0 ? round($u['ai_wins'] / $aiG, 4) : 0,
        'streak'    => (int) $u['streak'],
        'bestStreak'=> (int) $u['best_streak'],
        'createdAt' => $u['created_at'],
        'online'    => !empty($u['last_seen']) && strtotime($u['last_seen']) > time() - 40,
    ];
}

/** 仅给「自己」看的完整信息 */
function gmk_self_user($u)
{
    $p = gmk_public_user($u);
    if ($p) {
        $p['isGuest'] = !empty($u['is_guest']);
    }
    return $p;
}

/* ------------------------------------------------------------------ 杂项 */

function gmk_code($len = 6)
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混淆字符
    $out = '';
    for ($i = 0; $i < $len; $i++) {
        $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    return $out;
}

function gmk_unique_room_code()
{
    for ($i = 0; $i < 12; $i++) {
        $c = gmk_code(6);
        if (!DB::one('SELECT id FROM ' . DB::q('rooms') . ' WHERE code = ?', [$c])) {
            return $c;
        }
    }
    return gmk_code(8);
}

function gmk_ago($seconds)
{
    return date('Y-m-d H:i:s', time() - $seconds);
}

/**
 * 把数据库报错翻译成「能照着修」的提示，安装和运行时的报错都用它。
 */
function gmk_db_hint($msg)
{
    $m = strtolower((string) $msg);
    if (strpos($m, 'could not find driver') !== false) {
        return 'PHP 没有加载 pdo_mysql 扩展。请在 php.ini 里启用 extension=pdo_mysql，'
             . '并确认 PHP 目录在纯英文路径下（Windows 版 PHP 在中文路径下无法加载任何扩展）。';
    }
    if (strpos($m, '2002') !== false || strpos($m, 'connection refused') !== false
        || strpos($m, 'no connection could be made') !== false || strpos($m, 'actively refused') !== false
        || strpos($m, '10061') !== false) {
        return '连不上 MySQL 服务器。请确认 MySQL 服务已经启动，并且 host / port 配置正确（默认 127.0.0.1:3306）。';
    }
    if (strpos($m, '1045') !== false || strpos($m, 'access denied') !== false) {
        return 'MySQL 用户名或密码不正确，请核对 config.php 里的 db.user / db.pass。';
    }
    if (strpos($m, '1049') !== false || strpos($m, 'unknown database') !== false) {
        return '目标数据库不存在。访问 install.php 会自动创建，也可以手动执行 sql/schema.mysql.sql。';
    }
    if (strpos($m, '1044') !== false || strpos($m, 'access denied for user') !== false) {
        return '当前 MySQL 账号没有操作该数据库的权限，请给该账号授权或换一个账号。';
    }
    if (strpos($m, '2006') !== false || strpos($m, 'gone away') !== false) {
        return 'MySQL 连接被中断，服务可能刚重启，刷新页面重试即可。';
    }
    return '';
}

function gmk_clamp($v, $min, $max)
{
    return max($min, min($max, $v));
}
