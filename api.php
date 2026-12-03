<?php
/**
 * 接口入口。所有请求都走 /api.php?action=xxx（也支持 POST JSON）。
 */

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/api_auth.php';
require __DIR__ . '/lib/api_room.php';

$action = (string) gmk_param('action', '');

$routes = [
    // 账号
    'register'       => 'api_auth_register',
    'login'          => 'api_auth_login',
    'logout'         => 'api_auth_logout',
    'me'             => 'api_auth_me',
    'guest'          => 'api_auth_guest',
    'update_profile' => 'api_auth_update_profile',
    'my_games'       => 'api_auth_my_games',
    'leaderboard'    => 'api_auth_leaderboard',

    // 大厅
    'lobby'          => 'api_lobby',

    // 房间
    'create'         => 'api_room_create',
    'join'           => 'api_room_join',
    'quick'          => 'api_room_quick',
    'state'          => 'api_room_state',
    'poll'           => 'api_room_poll',
    'place'          => 'api_room_place',
    'resign'         => 'api_room_resign',
    'undo_request'   => 'api_room_undo_request',
    'undo_respond'   => 'api_room_undo_respond',
    'restart'        => 'api_room_restart',
    'rematch'        => 'api_room_rematch',
    'leave'          => 'api_room_leave',
    'claim_win'      => 'api_room_claim_win',
    'chat'           => 'api_room_chat',
];

if ($action === '') {
    gmk_ok([
        'service' => gmk_cfg('app.name', '五子棋'),
        'driver'  => DB::driver(),
        'actions' => array_keys($routes),
        'time'    => DB::now(),
    ]);
}

if (!isset($routes[$action])) {
    gmk_err('未知接口：' . $action, 404);
}

try {
    // 先探测连接，把「连不上数据库」和「没建表」区分开，报错要能直接照着修
    try {
        DB::pdo();
    } catch (Throwable $e) {
        $hint = gmk_db_hint($e->getMessage());
        gmk_err(
            '数据库连接失败' . ($hint !== '' ? '：' . $hint : '，请检查 config.php 配置。'),
            503,
            [
                'need_install' => true,
                'dbError'      => gmk_cfg('app.debug', false) ? $e->getMessage() : null,
            ]
        );
    }

    if (!DB::tableExists('users')) {
        $tables = DB::tableList();
        $dbName = DB::dbName();
        gmk_err(
            '数据库「' . $dbName . '」里还没有建表（当前共 ' . count($tables) . ' 张表）'
            . '，请访问 install.php 完成安装',
            503,
            [
                'need_install' => true,
                'db'           => $dbName,
                'tables'       => $tables,
                'installUrl'   => rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/') . '/install.php',
            ]
        );
    }

    // 线上升级：表结构版本变了就自动补列。
    // maybeMigrate() 返回「仍然缺失的列」，空数组表示一切正常。
    $missing = [];
    try {
        if (!method_exists('DB', 'maybeMigrate')) {
            gmk_err(
                '服务端文件版本不一致：lib/db.php 过旧，缺少自动升级能力。'
                . '请把最新的 lib/ 目录（尤其是 lib/db.php、lib/rules*.php）完整上传覆盖。',
                503,
                ['need_install' => true, 'code' => 'STALE_DB_PHP']
            );
        }
        $missing = DB::maybeMigrate();
    } catch (Throwable $e) {
        // 补列失败也要说清楚，别让用户对着 SQL 报错猜
        gmk_err(
            '数据库表结构升级失败：' . $e->getMessage(),
            503,
            ['need_install' => true, 'code' => 'MIGRATE_FAILED']
        );
    }

    if ($missing) {
        $alter = [];
        foreach ($missing as $m) {
            if (substr($m, -2) !== '.*') {
                $alter[] = $m;
            }
        }
        gmk_err(
            '数据库表结构过旧，缺少字段：' . implode('、', $missing)
            . '。自动补列没成功' . (DB::$lastErrors ? '（' . implode('；', array_slice(DB::$lastErrors, 0, 3)) . '）' : '')
            . '。可以手动执行 sql/upgrade.mysql.sql 里的 ALTER 语句，'
            . '或直接访问 install.php 重跑安装。',
            503,
            [
                'need_install' => true,
                'code'         => 'SCHEMA_OUTDATED',
                'missing'      => $missing,
                'alter'        => $alter,
            ]
        );
    }

    call_user_func($routes[$action]);
} catch (Throwable $e) {
    $msg = '服务器开小差了，请稍后重试';
    if (gmk_cfg('app.debug', false)) {
        $msg = $e->getMessage() . ' @ ' . basename($e->getFile()) . ':' . $e->getLine();
    } else {
        error_log('[gomoku] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    }
    gmk_err($msg, 500);
}
