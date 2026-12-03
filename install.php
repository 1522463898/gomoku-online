<?php
/**
 * 安装向导：
 *   - 浏览器访问  http://你的域名/install.php
 *   - 命令行执行  php install.php
 * 会自动建库、建表、写入演示数据（可重复执行，不会清空已有数据）。
 */

require __DIR__ . '/lib/bootstrap.php';

$isCli = (PHP_SAPI === 'cli');
$log   = [];
$fatal = null;
$fatalHint = '';

$dbCfg = $GMK_CFG['db'];

/* ---------- 环境体检 ---------- */
$env = [
    'PHP 版本'        => PHP_VERSION,
    'PHP 目录'        => PHP_BINARY,
    'PDO 驱动'        => implode('、', PDO::getAvailableDrivers()) ?: '（一个都没有）',
    'pdo_mysql 扩展'  => extension_loaded('pdo_mysql') ? '已加载' : '未加载',
    '数据库驱动'      => $dbCfg['driver'],
    '连接目标'        => $dbCfg['driver'] === 'sqlite'
        ? ('SQLite · ' . ($dbCfg['sqlite_path'] ?? ''))
        : sprintf('MySQL %s:%d / %s（用户 %s）', $dbCfg['host'], $dbCfg['port'], $dbCfg['name'], $dbCfg['user']),
];

/* ---------- MySQL：库不存在时先建库 ---------- */
if ($dbCfg['driver'] === 'mysql') {
    try {
        DB::pdo();
    } catch (Throwable $e) {
        $msg  = $e->getMessage();
        $hint = gmk_db_hint($msg);
        if (stripos($msg, 'Unknown database') !== false) {
            try {
                $dsn = sprintf('mysql:host=%s;port=%d;charset=%s', $dbCfg['host'], $dbCfg['port'], $dbCfg['charset']);
                $root = new PDO($dsn, $dbCfg['user'], $dbCfg['pass'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
                $dbName = preg_replace('/[^A-Za-z0-9_]/', '', $dbCfg['name']);
                $root->exec("CREATE DATABASE IF NOT EXISTS `{$dbName}` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
                $log[] = "已创建数据库 {$dbName}（utf8mb4）";
            } catch (Throwable $e2) {
                $fatal = '无法创建数据库：' . $e2->getMessage();
                $fatalHint = gmk_db_hint($e2->getMessage());
            }
        } else {
            $fatal = '数据库连接失败：' . $msg;
            $fatalHint = $hint;
        }
    }
}

/* ---------- 建表 ---------- */
if (!$fatal) {
    $env['当前数据库'] = DB::dbName();
    try {
        $tables = DB::installSchema();
        $log[] = '表结构就绪：' . implode('、', $tables);
    } catch (Throwable $e) {
        $fatal = '建表失败：' . $e->getMessage();
        $fatalHint = gmk_db_hint($e->getMessage());
    }
}

/* ---------- 建完立刻回读校验（这一步能提前发现「连的库和建表的库不是同一个」）---------- */
if (!$fatal) {
    $found = DB::tableList();
    if (DB::tableExists('users')) {
        $log[] = '回读校验通过：当前库共 ' . count($found) . ' 张表';
    } else {
        $fatal = '建表语句执行成功，但回读时找不到表。';
        $fatalHint = '当前连接的数据库是「' . DB::dbName() . '」。'
            . '常见原因：config.php 里的 db.name 与实际建表的库不一致，'
            . '或者这个 MySQL 账号没有该库的查询权限。';
    }
}

/* ---------- 补列：老版本升级上来的表可能缺字段 ---------- */
if (!$fatal) {
    try {
        $added = DB::migrate();
        if ($added) {
            $log[] = '已补上缺失的字段：' . implode('、', $added);
        }
        $stillMissing = DB::missingColumns();
        if ($stillMissing) {
            $fatal = '以下字段仍然缺失：' . implode('、', $stillMissing);
            $fatalHint = '自动补列没成功'
                . (DB::$lastErrors ? '（' . implode('；', array_slice(DB::$lastErrors, 0, 3)) . '）' : '')
                . '。请手动执行 sql/upgrade.mysql.sql 里的 ALTER 语句 —— '
                . '通常是这个数据库账号没有 ALTER 权限。';
        } else {
            $log[] = '表结构版本 v' . DB::SCHEMA_VERSION . ' 校验通过';
            @file_put_contents(GMK_ROOT . '/data/.schema', (string) DB::SCHEMA_VERSION);
        }
    } catch (Throwable $e) {
        $fatal = '表结构校验失败：' . $e->getMessage();
        $fatalHint = '请确认数据库账号有 ALTER 权限，或手动执行 sql/upgrade.mysql.sql。';
    }
}

/* ---------- 演示数据 ---------- */
if (!$fatal) {
    try {
        $exists = DB::one('SELECT id FROM ' . DB::q('users') . ' WHERE username = ?', ['demo']);
        if (!$exists) {
            $id = DB::insert('users', [
                'username'      => 'demo',
                'password_hash' => password_hash('demo123', PASSWORD_DEFAULT),
                'nickname'      => '演示棋手',
                'is_guest'      => 0,
                'rating'        => 1200,
                'created_at'    => DB::now(),
                'last_seen'     => DB::now(),
            ]);
            $log[] = '已创建演示账号：demo / demo123';
        } else {
            $log[] = '演示账号已存在，跳过';
        }
        if (!DB::one('SELECT id FROM ' . DB::q('rooms') . ' LIMIT 1')) {
            DB::insert('rooms', [
                'code'           => gmk_unique_room_code(),
                'title'          => '演示房间（可进来观战）',
                'host_id'        => 0,
                'black_id'       => 0,
                'white_id'       => 0,
                'black_name'     => '等待中',
                'white_name'     => '等待中',
                'ai_side'        => -1,
                'board_size'     => 15,
                'status'         => 0,
                'turn'           => GMK_BLACK,
                'moves'          => '[]',
                'version'        => 1,
                'is_public'      => 1,
                'allow_spectate' => 1,
                'created_at'     => DB::now(),
                'updated_at'     => DB::now(),
            ]);
            $log[] = '已创建 1 个演示房间';
        }
    } catch (Throwable $e) {
        $log[] = '演示数据写入失败（不影响使用）：' . $e->getMessage();
    }
}

$driver = $dbCfg['driver'];
$dbInfo = $driver === 'sqlite'
    ? ('SQLite · ' . ($dbCfg['sqlite_path'] ?? ''))
    : sprintf('MySQL %s:%d / %s', $dbCfg['host'], $dbCfg['port'], $dbCfg['name']);

if ($isCli) {
    echo "五子棋对战系统 —— 安装\n";
    echo str_repeat('-', 48), "\n";
    foreach ($env as $k => $v) {
        $pad = 16 - mb_strwidth($k, 'UTF-8');
        echo $k . str_repeat(' ', max(1, $pad)) . ": {$v}\n";
    }
    echo str_repeat('-', 48), "\n";
    if ($fatal) {
        echo "✗ {$fatal}\n";
        if ($fatalHint !== '') {
            echo "\n怎么修：{$fatalHint}\n";
        }
        exit(1);
    }
    foreach ($log as $l) {
        echo "✓ {$l}\n";
    }
    echo "\n安装完成。启动开发服务器：\n";
    echo "  php -S 0.0.0.0:8080 -t " . GMK_ROOT . "\n";
    echo "然后访问 http://localhost:8080/\n";
    exit(0);
}

$ok = !$fatal;
?>
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>安装 · 五子棋对战系统</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.7 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
       background:radial-gradient(1200px 600px at 20% -10%,#dbe7ff 0%,transparent 60%),radial-gradient(900px 500px at 100% 0%,#e6dcff 0%,transparent 55%),#f6f7fb;color:#1b2233}
  .card{width:min(680px,92vw);background:rgba(255,255,255,.86);backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.9);
        border-radius:20px;box-shadow:0 24px 60px -24px rgba(31,45,90,.35);padding:34px 34px 28px}
  h1{margin:0 0 6px;font-size:23px;letter-spacing:.5px}
  .sub{color:#6b7689;font-size:13.5px;margin-bottom:22px}
  .badge{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;margin-bottom:16px}
  .badge.ok{background:#e6f8ee;color:#137a45}
  .badge.bad{background:#fdeaea;color:#b3261e}
  ul{margin:0;padding:0;list-style:none}
  li{padding:9px 0 9px 26px;position:relative;border-bottom:1px dashed #e8ecf4;font-size:14px}
  li:last-child{border-bottom:0}
  li::before{content:"✓";position:absolute;left:2px;color:#18a058;font-weight:700}
  li.err::before{content:"✕";color:#d03050}
  .kv{display:flex;gap:10px;font-size:13.5px;color:#41506b;background:#f3f6fc;border-radius:12px;padding:12px 14px;margin:18px 0 6px}
  .kv b{color:#1b2233;font-weight:600}
  a.btn{display:inline-block;margin-top:20px;padding:11px 22px;border-radius:12px;background:linear-gradient(135deg,#4f6bff,#7c5cff);
        color:#fff;text-decoration:none;font-weight:600;box-shadow:0 10px 24px -10px rgba(79,107,255,.8)}
  code{background:#eef1f8;padding:2px 7px;border-radius:6px;font-size:13px}
  .hint{margin-top:14px;font-size:12.5px;color:#7b869a}
  .hintbox{margin:16px 0 6px;padding:14px 16px;border-radius:12px;background:#fff8e8;border:1px solid #f3dfae}
  .hintbox b{display:block;font-size:13px;color:#8a5a00;margin-bottom:5px}
  .hintbox p{margin:0;font-size:13px;line-height:1.75;color:#6b4a08}
  .env{margin-top:16px;font-size:12.5px;color:#5a6580}
  .env summary{cursor:pointer;color:#41506b;font-weight:600;font-size:13px;padding:4px 0}
  .env table{width:100%;border-collapse:collapse;margin-top:8px}
  .env th{text-align:left;font-weight:600;color:#7b869a;padding:5px 10px 5px 0;white-space:nowrap;vertical-align:top}
  .env td{padding:5px 0;word-break:break-all;color:#2a3450}
</style>
</head>
<body>
<div class="card">
  <span class="badge <?= $ok ? 'ok' : 'bad' ?>"><?= $ok ? '安装完成' : '安装失败' ?></span>
  <h1>五子棋 · 联机对战系统</h1>
  <div class="sub">数据库连接与表结构初始化</div>

  <div class="kv"><span>连接目标</span><b><?= htmlspecialchars($env['连接目标']) ?></b></div>

  <ul>
    <?php if ($fatal): ?>
      <li class="err"><?= htmlspecialchars($fatal) ?></li>
    <?php else: ?>
      <?php foreach ($log as $l): ?>
        <li><?= htmlspecialchars($l) ?></li>
      <?php endforeach; ?>
    <?php endif; ?>
  </ul>

  <?php if ($fatal && $fatalHint !== ''): ?>
    <div class="hintbox">
      <b>怎么修</b>
      <p><?= htmlspecialchars($fatalHint) ?></p>
    </div>
  <?php endif; ?>

  <details class="env">
    <summary>环境体检</summary>
    <table>
      <?php foreach ($env as $k => $v): ?>
        <tr><th><?= htmlspecialchars($k) ?></th><td><?= htmlspecialchars($v) ?></td></tr>
      <?php endforeach; ?>
    </table>
  </details>

  <?php if ($ok): ?>
    <a class="btn" href="./">进入游戏 →</a>
    <div class="hint">提示：如果页面上线后仍提示未安装，请检查 <code>config.php</code> 里的数据库账号密码。</div>
  <?php else: ?>
    <div class="hint">改完 <code>config.php</code> 或启动 MySQL 服务后，刷新本页重试。</div>
  <?php endif; ?>
</div>
</body>
</html>
