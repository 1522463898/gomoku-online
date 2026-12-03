<?php
/**
 * 自检页 —— 部署到服务器后打开 你的域名/check.php
 *
 * 只读诊断，不会改动任何数据，也不会输出数据库密码。
 * 用来排查「连不上数据库 / 提示未初始化 / 页面报错」这类问题。
 */

require __DIR__ . '/lib/bootstrap.php';

$cfg  = $GMK_CFG;
$rows = [];
$fatal = '';

/* ---------- 1. 运行环境 ---------- */
$rows['运行环境'] = [
    'PHP 版本'      => PHP_VERSION,
    '运行方式'      => PHP_SAPI,
    'PHP 目录'      => PHP_BINARY,
    'PHP 配置文件'  => php_ini_loaded_file() ?: '（未加载任何 php.ini）',
    '系统时区'      => date_default_timezone_get(),
    '当前时间'      => date('Y-m-d H:i:s'),
];

/* ---------- 2. 扩展 ---------- */
$drivers = PDO::getAvailableDrivers();
$rows['PHP 扩展'] = [
    'PDO'           => class_exists('PDO') ? '✓ 可用' : '✗ 不可用',
    '已加载的 PDO 驱动' => $drivers ? implode('、', $drivers) : '（一个都没有）',
    'pdo_mysql'     => extension_loaded('pdo_mysql') ? '✓ 已加载' : '✗ 未加载',
    'pdo_sqlite'    => extension_loaded('pdo_sqlite') ? '✓ 已加载' : '✗ 未加载',
    'mbstring'      => extension_loaded('mbstring') ? '✓ 已加载' : '✗ 未加载（昵称截断会异常）',
    'json'          => extension_loaded('json') ? '✓ 已加载' : '✗ 未加载',
];

/* ---------- 3. 配置 ---------- */
$db = $cfg['db'];
$rows['数据库配置'] = [
    '驱动'    => $db['driver'],
    '主机'    => $db['driver'] === 'mysql' ? ($db['host'] . ':' . $db['port']) : '-',
    '库名'    => $db['driver'] === 'mysql' ? $db['name'] : ($db['sqlite_path'] ?? ''),
    '账号'    => $db['driver'] === 'mysql' ? $db['user'] : '-',
    '密码'    => $db['driver'] === 'mysql' ? (($db['pass'] === '') ? '（空）' : '已设置（不显示）') : '-',
    '字符集'  => $db['charset'] ?? '-',
];

/* ---------- 4. 连接测试 ---------- */
$conn = [];
$fatal = '';
try {
    DB::pdo();
    $conn['连接结果'] = '✓ 成功';
} catch (Throwable $e) {
    $conn['连接结果'] = '✗ 失败';
    $fatal = $e->getMessage();
    $hint  = gmk_db_hint($fatal);
    if ($hint !== '') {
        $conn['怎么修'] = $hint;
    }
}

/* ---------- 5. 库与表 ---------- */
$tables = [];
$missing = [];
if (!$fatal) {
    $conn['当前数据库'] = DB::dbName();
    $tables = DB::tableList();
    $conn['表数量'] = count($tables);

    $need = ['users', 'sessions', 'rooms', 'chats', 'presence', 'matches'];
    foreach ($need as $t) {
        if (!in_array($t, $tables, true)) {
            $missing[] = $t;
        }
    }
    $conn['缺失的表'] = $missing ? implode('、', $missing) : '（无）';
    $conn['users 表探测'] = DB::tableExists('users') ? '✓ 能读到' : '✗ 读不到';
}

/* ---------- 5.5 表结构版本 ---------- */
$schema = [];
$missingCols = [];
$migrateErrs = [];
if (!$fatal) {
    $stampFile = GMK_ROOT . '/data/.schema';
    $stampVal  = @file_get_contents($stampFile);
    try {
        $missingCols = DB::maybeMigrate();
        $migrateErrs = DB::$lastErrors;
        $schema['表结构版本'] = '代码期望 v' . DB::SCHEMA_VERSION
            . '（data/.schema = ' . ($stampVal === false ? '不存在' : trim($stampVal)) . '）';
        $schema['缺失的字段'] = $missingCols ? implode('、', $missingCols) : '（无）';
        if ($migrateErrs) {
            $schema['补列失败原因'] = implode('；', array_slice($migrateErrs, 0, 4));
        }
    } catch (Throwable $e) {
        $schema['表结构检查'] = '失败：' . $e->getMessage();
    }
    if ($schema) {
        $rows['表结构'] = $schema;
    }
}

/* ---------- 6. 结论 ---------- */
if ($fatal) {
    $verdict = ['level' => 'bad', 'text' => '数据库连不上，先按「怎么修」处理'];
} elseif ($missingCols) {
    $verdict = ['level' => 'warn', 'text' => '数据库连上了，但表结构过旧（缺 ' . implode('、', $missingCols) . '）'];
} elseif ($missing) {
    $verdict = ['level' => 'warn', 'text' => '数据库连上了，但表还没建全 —— 访问 install.php 完成安装'];
} else {
    $verdict = ['level' => 'ok', 'text' => '一切正常，数据库已就绪'];
}

/* ---------- 输出 ---------- */
if (($argv[1] ?? '') === '--json' || (gmk_param('format') === 'json')) {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'ok'      => $verdict['level'] === 'ok',
        'verdict' => $verdict,
        'groups'  => array_merge($rows, ['连接与表' => $conn]),
        'error'   => $fatal,
        'tables'  => $tables,
    ], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    exit;
}

if (PHP_SAPI === 'cli') {
    echo "五子棋 · 自检\n" . str_repeat('=', 52) . "\n";
    foreach (array_merge($rows, ['连接与表' => $conn]) as $group => $items) {
        echo "\n[{$group}]\n";
        foreach ($items as $k => $v) {
            $pad = 18 - mb_strwidth($k, 'UTF-8');
            echo '  ' . $k . str_repeat(' ', max(1, $pad)) . ': ' . $v . "\n";
        }
    }
    echo "\n" . str_repeat('=', 52) . "\n" . $verdict['text'] . "\n";
    exit($verdict['level'] === 'ok' ? 0 : 1);
}
?>
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>自检 · 五子棋对战系统</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:36px 16px;font:15px/1.7 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
       background:radial-gradient(900px 500px at 12% -10%,rgba(79,95,232,.13),transparent 62%),
                  radial-gradient(800px 480px at 92% 0%,rgba(124,77,255,.11),transparent 60%),#f4f6fc;color:#151b2e}
  .card{max-width:820px;margin:0 auto;background:#fff;border:1px solid #e4e9f4;border-radius:22px;
        box-shadow:0 18px 44px -22px rgba(31,45,90,.22);padding:30px 32px 26px}
  h1{margin:0 0 4px;font-size:21px}
  .sub{color:#7b8598;font-size:13px;margin-bottom:20px}
  .verdict{padding:12px 16px;border-radius:12px;font-weight:600;font-size:14px;margin-bottom:22px}
  .v-ok{background:#e8f8ef;color:#137a45;border:1px solid #b7e7cd}
  .v-warn{background:#fff8e8;color:#8a5a00;border:1px solid #f3dfae}
  .v-bad{background:#fdeaea;color:#b3261e;border:1px solid #f5c2c0}
  h2{font-size:13px;color:#41506b;margin:20px 0 8px;letter-spacing:.5px}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  th{text-align:left;font-weight:500;color:#7b8598;padding:7px 12px 7px 0;white-space:nowrap;vertical-align:top;width:170px}
  td{padding:7px 0;word-break:break-all;color:#242c44}
  tr+tr th,tr+tr td{border-top:1px solid #f0f3f9}
  .hint{margin-top:22px;font-size:12.5px;color:#7b8598}
  a.btn{display:inline-block;margin-top:18px;padding:10px 20px;border-radius:11px;text-decoration:none;
        background:linear-gradient(135deg,#4f5fe8,#7c4dff);color:#fff;font-weight:600;font-size:13.5px}
  code{background:#eef1f8;padding:2px 7px;border-radius:6px;font-size:13px}
  .tbl-list{font-size:12.5px;color:#41506b;background:#f7f9fd;border:1px solid #e9eef7;border-radius:10px;padding:10px 14px;margin-top:8px;word-break:break-all}
</style>
</head>
<body>
<div class="card">
  <h1>五子棋 · 联机对战 —— 自检</h1>
  <div class="sub">只读诊断，不会改动任何数据，也不会显示数据库密码</div>

  <div class="verdict v-<?= $verdict['level'] ?>"><?= htmlspecialchars($verdict['text']) ?></div>

  <?php foreach (array_merge($rows, ['连接与表' => $conn]) as $group => $items): ?>
    <h2><?= htmlspecialchars($group) ?></h2>
    <table>
      <?php foreach ($items as $k => $v): ?>
        <tr><th><?= htmlspecialchars($k) ?></th><td><?= htmlspecialchars((string) $v) ?></td></tr>
      <?php endforeach; ?>
    </table>
  <?php endforeach; ?>

  <?php if ($tables): ?>
    <h2>当前库里的表</h2>
    <div class="tbl-list"><?= htmlspecialchars(implode('、', $tables)) ?></div>
  <?php endif; ?>

  <?php if ($missingCols): ?>
    <div class="hintbox">
      <b>表结构过旧，需要补列</b>
      <p>缺少字段：<?= htmlspecialchars(implode('、', $missingCols)) ?></p>
      <p>自动补列没成功<?= $migrateErrs ? '（' . htmlspecialchars(implode('；', array_slice($migrateErrs, 0, 3))) . '）' : '' ?>。
         可以手动执行 <code>sql/upgrade.mysql.sql</code> 里的 ALTER 语句，
         或者访问 <a href="./install.php">install.php</a> 重跑一次安装。</p>
    </div>
  <?php endif; ?>

  <?php if (!$fatal && $missing): ?>
    <a class="btn" href="./install.php">去安装 →</a>
  <?php elseif (!$fatal && !$missingCols): ?>
    <a class="btn" href="./">进入游戏 →</a>
  <?php endif; ?>

  <div class="hint">
    提示：把这个页面收藏起来，换服务器或改配置后可以随时复查。
    命令行运行 <code>php check.php</code> 也能得到同样的结果（加 <code>--json</code> 输出 JSON）。
  </div>
</div>
</body>
</html>
