<?php
/**
 * 引导文件：加载配置、注册错误处理、初始化数据库。
 * 所有接口（api.php / install.php）都以它开头。
 */

define('GMK_ROOT', dirname(__DIR__));

$GMK_CFG = require GMK_ROOT . '/config.php';

// 环境变量覆盖：方便本地用 SQLite 试跑，也方便线上用环境变量注入数据库密码
foreach ([
    'GMK_DB_DRIVER' => 'driver',
    'GMK_DB_HOST'   => 'host',
    'GMK_DB_PORT'   => 'port',
    'GMK_DB_NAME'   => 'name',
    'GMK_DB_USER'   => 'user',
    'GMK_DB_PASS'   => 'pass',
] as $env => $key) {
    $v = getenv($env);
    if ($v !== false && $v !== '') {
        $GMK_CFG['db'][$key] = $key === 'port' ? (int) $v : $v;
    }
}
if (($d = getenv('GMK_DEBUG')) !== false && $d !== '') {
    $GMK_CFG['app']['debug'] = $d === '1';
}

// 应用参数也支持环境变量覆盖（测试和调优用）
foreach ([
    'GMK_IDLE_LIMIT'    => 'idle_limit',
    'GMK_TIME_LIMIT'    => 'time_limit',
    'GMK_POLL_INTERVAL' => 'poll_interval_ms',
    'GMK_POLL_TIMEOUT'  => 'poll_timeout',
] as $env => $key) {
    $v = getenv($env);
    if ($v !== false && $v !== '') {
        $GMK_CFG['app'][$key] = (int) $v;
    }
}

$GLOBALS['GMK_CFG'] = $GMK_CFG;

date_default_timezone_set($GMK_CFG['app']['timezone'] ?? 'Asia/Shanghai');

if (!empty($GMK_CFG['app']['debug'])) {
    ini_set('display_errors', '1');
    error_reporting(E_ALL);
} else {
    ini_set('display_errors', '0');
    error_reporting(E_ALL & ~E_DEPRECATED & ~E_NOTICE);
}

// 接口永远只吐 JSON：任何致命错误都包装成 {"ok":false,...}
if (PHP_SAPI !== 'cli') {
    ob_start();
    register_shutdown_function(function () {
        $e = error_get_last();
        if ($e && in_array($e['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
            while (ob_get_level() > 0) { ob_end_clean(); }
            if (!headers_sent()) {
                header('Content-Type: application/json; charset=utf-8');
                http_response_code(500);
            }
            $msg = '服务器内部错误';
            if (!empty($GLOBALS['GMK_CFG']['app']['debug'])) {
                $msg .= '：' . $e['message'] . ' @ ' . basename($e['file']) . ':' . $e['line'];
            }
            echo json_encode(['ok' => false, 'error' => $msg, 'code' => 'FATAL_ERROR'], JSON_UNESCAPED_UNICODE);
        }
    });
}

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/util.php';
require_once __DIR__ . '/game.php';
require_once __DIR__ . '/rules.php';

DB::init($GMK_CFG['db']);
