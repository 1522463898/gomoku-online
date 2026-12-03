<?php
/**
 * 表结构升级 / 自愈测试。
 *
 * 模拟线上最常见的两种情况：
 *   1. 老版本的表结构（缺 game / rematch_code），且 data/.schema 版本戳状态不对
 *   2. 没有主动调 maybeMigrate，直接跑一条带新字段的 SQL
 * 两种情况都应该能自己补列、不报错。
 *
 *   php tests/migrate_test.php
 */
require __DIR__ . '/../lib/bootstrap.php';

$PASS = 0;
$FAIL = 0;

function chk($name, $cond, $extra = '')
{
    global $PASS, $FAIL;
    if ($cond) { $PASS++; echo "  \033[32m✓\033[0m {$name}\n"; }
    else { $FAIL++; echo "  \033[31m✗\033[0m {$name}  {$extra}\n"; }
}

$dbFile   = __DIR__ . '/_migrate_test.sqlite';
$stamp    = GMK_ROOT . '/data/.schema';
$stampBak = @file_get_contents($stamp);

$clean = function () use ($dbFile, $stamp) {
    foreach ([$dbFile, $dbFile . '-wal', $dbFile . '-shm'] as $f) { @unlink($f); }
    @unlink($stamp);
};

echo "\n\033[36m▌1. 准备一份「老版本」表结构\033[0m";

$clean();
DB::init(['driver' => 'sqlite', 'sqlite_path' => $dbFile]);
DB::installSchema();
$have = DB::existingColumns('rooms');
chk('新库有 game 字段', isset($have['game']), implode(',', array_keys($have)));

// 把新字段删掉，模拟老版本
$pdo = DB::pdo();
$pdo->exec('ALTER TABLE rooms DROP COLUMN game');
$pdo->exec('ALTER TABLE rooms DROP COLUMN rematch_code');
$pdo->exec('ALTER TABLE rooms DROP COLUMN rematch_at');
$have = DB::existingColumns('rooms');
chk('已模拟成老表结构（无 game）', !isset($have['game']), implode(',', array_keys($have)));

echo "\n\033[36m▌2. 缺列清单能报出来\033[0m";
$missing = DB::missingColumns();
chk('检测到缺 game', in_array('rooms.game', $missing, true), json_encode($missing));
chk('检测到缺 rematch_code', in_array('rooms.rematch_code', $missing, true), json_encode($missing));
chk('其它表没有误报', count(array_filter($missing, function ($m) {
    return strpos($m, 'rooms.') !== 0;
})) === 0, json_encode($missing));

echo "\n\033[36m▌3. 版本戳不存在时 maybeMigrate 自动补列\033[0m";
@unlink($stamp);
$left = DB::maybeMigrate();
chk('补列后不再缺字段', $left === [], json_encode($left));
$have = DB::existingColumns('rooms');
chk('game 已补上', isset($have['game']), implode(',', array_keys($have)));
chk('rematch_code 已补上', isset($have['rematch_code']));
chk('补列后写入了版本戳', trim((string) @file_get_contents($stamp)) === (string) DB::SCHEMA_VERSION,
    @file_get_contents($stamp));

echo "\n\033[36m▌4. 版本戳「说谎」时的自愈（线上最常见的情况）\033[0m";
// 把列删掉，但把版本戳留成最新 —— 相当于「文件传了一半 / 补列被跳过」
$pdo->exec('ALTER TABLE rooms DROP COLUMN game');
file_put_contents($stamp, (string) DB::SCHEMA_VERSION);
$left = DB::maybeMigrate();
chk('版本戳一致时 maybeMigrate 会跳过（返回空）', $left === [], json_encode($left));
chk('此刻 game 确实又缺了', !isset(DB::existingColumns('rooms')['game']));

// 直接跑一条用到 game 的 SQL —— 应该触发自愈并成功
$sql = 'SELECT * FROM ' . DB::q('rooms') . ' WHERE game = ? LIMIT 1';
$err = null;
try {
    DB::all($sql, ['gomoku']);
} catch (Throwable $e) {
    $err = $e->getMessage();
}
chk('直接查 game 不再报错（已自愈）', $err === null, (string) $err);
chk('自愈后 game 回来了', isset(DB::existingColumns('rooms')['game']));

// 再查一次应该走正常路径
$err2 = null;
try { DB::all($sql, ['gomoku']); } catch (Throwable $e) { $err2 = $e->getMessage(); }
chk('第二次查询正常', $err2 === null, (string) $err2);

echo "\n\033[36m▌5. INSERT 带新字段也能自愈\033[0m";
DB::reset();                       // 清掉「本请求已自愈过」标记，模拟新的一次请求
$pdo = DB::pdo();
$pdo->exec('ALTER TABLE rooms DROP COLUMN game');
$ins = DB::insert('rooms', [
    'code' => 'TEST01', 'game' => 'go', 'title' => '迁移测试',
    'board_size' => 9, 'status' => 0, 'turn' => 0, 'moves' => '[]',
    'move_count' => 0, 'winner' => -1, 'version' => 1,
    'is_public' => 0, 'allow_spectate' => 1, 'time_limit' => 0,
    'created_at' => DB::now(), 'updated_at' => DB::now(),
]);
chk('INSERT 自动补列后成功', $ins > 0, (string) $ins);
$row = DB::one('SELECT * FROM ' . DB::q('rooms') . ' WHERE id = ?', [$ins]);
chk('写入的 game 值正确', ($row['game'] ?? '') === 'go', $row['game'] ?? 'null');

echo "\n\033[36m▌6. install.php 的补列路径\033[0m";
$pdo->exec('ALTER TABLE rooms DROP COLUMN rematch_at');
$added = DB::migrate();
chk('migrate 报告补上了 rematch_at', in_array('rooms.rematch_at', $added, true), json_encode($added));
chk('migrate 没有报错', DB::$lastErrors === [], json_encode(DB::$lastErrors));
chk('再查 missingColumns 为空', DB::missingColumns() === [], json_encode(DB::missingColumns()));

/* ---------- 收尾 ---------- */
DB::reset();
$clean();
if ($stampBak !== false) { @file_put_contents($stamp, $stampBak); }

echo "\n" . str_repeat('=', 56) . "\n";
if ($FAIL === 0) {
    echo "\033[32m全部通过：{$PASS} 项\033[0m\n";
} else {
    echo "\033[31m失败 {$FAIL} 项\033[0m / 通过 {$PASS} 项\n";
}
echo str_repeat('=', 56) . "\n";
exit($FAIL ? 1 : 0);
