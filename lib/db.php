<?php
/**
 * 极简数据访问层：同一份表定义，自动生成 MySQL 8.0 / SQLite 两套建表语句。
 * 只依赖 PDO，不依赖任何框架。
 */

class DB
{
    /** 表结构版本：改了 $tables 就把它 +1，线上会自动补列 */
    const SCHEMA_VERSION = 3;

    /** @var PDO|null */
    private static $pdo = null;
    private static $driver = 'mysql';
    private static $cfg = [];

    /* ------------------------------------------------------------------
       表定义
       类型关键字：
         pk / pkbig / pkstr      主键
         varchar(n) char(n) text json
         int tinyint smallint bigint double datetime
       修饰符（空格分隔）：
         null        允许为空（默认 NOT NULL）
         default X   默认值
         unique      唯一索引
       ------------------------------------------------------------------ */
    private static $tables = [
        'users' => [
            'id'            => 'pk',
            'username'      => 'varchar(32) null unique',
            'password_hash' => 'varchar(255) null',
            'nickname'      => 'varchar(32) default ""',
            'is_guest'      => 'tinyint default 0',
            'guest_token'   => 'char(32) null unique',
            'rating'        => 'int default 1200',
            'wins'          => 'int default 0',
            'losses'        => 'int default 0',
            'draws'         => 'int default 0',
            'ai_wins'       => 'int default 0',
            'ai_losses'     => 'int default 0',
            'games'         => 'int default 0',
            'streak'        => 'int default 0',
            'best_streak'   => 'int default 0',
            'created_at'    => 'datetime',
            'last_seen'     => 'datetime null',
        ],
        'sessions' => [
            'id'         => 'pk',
            'token'      => 'char(64) unique',
            'user_id'    => 'int default 0',
            'ip'         => 'varchar(45) default ""',
            'ua'         => 'varchar(160) default ""',
            'created_at' => 'datetime',
            'expires_at' => 'datetime',
        ],
        'rooms' => [
            'id'             => 'pk',
            'code'           => 'char(6) unique',
            'game'           => 'varchar(16) default "gomoku"',
            'title'          => 'varchar(48) default ""',
            'host_id'        => 'int default 0',
            'black_id'       => 'int default 0',
            'white_id'       => 'int default 0',
            'black_name'     => 'varchar(32) default ""',
            'white_name'     => 'varchar(32) default ""',
            'ai_side'        => 'tinyint default -1',
            'ai_level'       => 'tinyint default 2',
            'board_size'     => 'tinyint default 15',
            'status'         => 'tinyint default 0',
            'turn'           => 'tinyint default 0',
            'moves'          => 'json null',
            'move_count'     => 'int default 0',
            'winner'         => 'tinyint default -1',
            'win_reason'     => 'varchar(24) default ""',
            'win_cells'      => 'varchar(64) default ""',
            'version'        => 'int default 0',
            'is_public'      => 'tinyint default 1',
            'allow_spectate' => 'tinyint default 1',
            'time_limit'     => 'int default 0',
            'turn_started'   => 'datetime null',
            'undo_req'       => 'json null',
            'chat_seq'       => 'int default 0',
            'rematch_code'   => 'char(6) null',
            'rematch_at'     => 'datetime null',
            'created_at'     => 'datetime',
            'updated_at'     => 'datetime',
            'finished_at'    => 'datetime null',
        ],
        'chats' => [
            'id'         => 'pkbig',
            'room_id'    => 'int default 0',
            'user_id'    => 'int default 0',
            'nickname'   => 'varchar(32) default ""',
            'body'       => 'varchar(240) default ""',
            'kind'       => 'tinyint default 0',
            'created_at' => 'datetime',
        ],
        'presence' => [
            'id'        => 'pk',
            'room_id'   => 'int default 0',
            'user_id'   => 'int default 0',
            'role'      => 'tinyint default 0',
            'last_seen' => 'datetime',
        ],
        'matches' => [
            'id'         => 'pk',
            'room_id'    => 'int default 0',
            'black_id'   => 'int default 0',
            'white_id'   => 'int default 0',
            'black_name' => 'varchar(32) default ""',
            'white_name' => 'varchar(32) default ""',
            'winner'     => 'tinyint default -1',
            'reason'     => 'varchar(24) default ""',
            'move_count' => 'int default 0',
            'vs_ai'      => 'tinyint default 0',
            'ai_level'   => 'tinyint default 2',
            'duration'   => 'int default 0',
            'created_at' => 'datetime',
        ],
    ];

    private static $uniques = [
        'presence' => [['room_id', 'user_id']],
    ];

    private static $indexes = [
        'users'    => [['is_guest'], ['rating'], ['last_seen']],
        'sessions' => [['user_id'], ['expires_at']],
        'rooms'    => [['status'], ['is_public'], ['updated_at'], ['host_id']],
        'chats'    => [['room_id', 'id']],
        'presence' => [['room_id'], ['last_seen']],
        'matches'  => [['black_id'], ['white_id'], ['created_at']],
    ];

    /* ------------------------------------------------------------------
       连接
       ------------------------------------------------------------------ */
    public static function init(array $cfg)
    {
        self::$cfg    = $cfg;
        self::$driver = strtolower($cfg['driver'] ?? 'mysql');
    }

    public static function driver()
    {
        return self::$driver;
    }

    /** @return PDO */
    public static function pdo()
    {
        if (self::$pdo instanceof PDO) {
            return self::$pdo;
        }
        $cfg = self::$cfg;
        try {
            if (self::$driver === 'sqlite') {
                $path = $cfg['sqlite_path'] ?? (__DIR__ . '/../data/gomoku.sqlite');
                $dir  = dirname($path);
                if (!is_dir($dir)) {
                    @mkdir($dir, 0777, true);
                }
                $pdo = new PDO('sqlite:' . $path, null, null, [
                    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                ]);
                $pdo->exec('PRAGMA journal_mode=WAL');
                $pdo->exec('PRAGMA busy_timeout=5000');
            } else {
                $dsn = sprintf(
                    'mysql:host=%s;port=%d;dbname=%s;charset=%s',
                    $cfg['host'] ?? '127.0.0.1',
                    $cfg['port'] ?? 3306,
                    $cfg['name'] ?? 'gomoku',
                    $cfg['charset'] ?? 'utf8mb4'
                );
                $pdo = new PDO($dsn, $cfg['user'] ?? 'root', $cfg['pass'] ?? '', [
                    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES   => false,
                ]);
            }
        } catch (PDOException $e) {
            // 不加前缀，调用方会补上「数据库连接失败：」，避免重复
            throw new RuntimeException($e->getMessage(), 0, $e);
        }
        self::$pdo = $pdo;
        return self::$pdo;
    }

    /* ------------------------------------------------------------------
       查询
       ------------------------------------------------------------------ */

    /** 本次请求是否已经尝试过「缺列自愈」，避免反复重试 */
    private static $healed = false;

    /** 断开当前连接（测试 / 切换数据库用） */
    public static function reset()
    {
        self::$pdo = null;
        self::$healed = false;
        self::$lastErrors = [];
    }

    /**
     * 执行 SQL。
     * 如果报「字段不存在」（比如线上没来得及补列），会自动补列并重试一次 ——
     * 这样即使 data/.schema 版本戳状态不对，也能自己恢复。
     */
    public static function run($sql, array $params = [])
    {
        try {
            $st = self::pdo()->prepare($sql);
            $st->execute($params);
            return $st;
        } catch (PDOException $e) {
            if (!self::$healed && self::isMissingColumn($e)) {
                self::$healed = true;
                $added = self::migrate();
                if ($added) {
                    $st = self::pdo()->prepare($sql);
                    $st->execute($params);
                    return $st;
                }
            }
            throw $e;
        }
    }

    /** 判断异常是不是「字段不存在」 */
    public static function isMissingColumn(Throwable $e)
    {
        $m = $e->getMessage();
        return strpos($m, '1054') !== false            // MySQL: Unknown column
            || stripos($m, 'Unknown column') !== false
            || stripos($m, 'no such column') !== false     // SQLite SELECT
            || stripos($m, 'has no column named') !== false // SQLite INSERT
            || stripos($m, 'does not have a column') !== false;
    }

    public static function all($sql, array $params = [])
    {
        return self::run($sql, $params)->fetchAll();
    }

    public static function one($sql, array $params = [])
    {
        $r = self::run($sql, $params)->fetch();
        return $r === false ? null : $r;
    }

    public static function val($sql, array $params = [], $default = null)
    {
        $v = self::run($sql, $params)->fetchColumn();
        return $v === false ? $default : $v;
    }

    /* ------------------------------------------------------------------
       写操作（自动按列白名单过滤，防止越权字段）
       ------------------------------------------------------------------ */
    public static function columns($table)
    {
        return array_keys(self::$tables[$table] ?? []);
    }

    public static function filterCols($table, array $data)
    {
        $cols = self::columns($table);
        $out  = [];
        foreach ($data as $k => $v) {
            if (in_array($k, $cols, true)) {
                $out[$k] = $v;
            }
        }
        return $out;
    }

    public static function insert($table, array $data)
    {
        $data = self::filterCols($table, $data);
        if (!$data) {
            throw new InvalidArgumentException("insert($table) 没有可写入的字段");
        }
        $cols = array_keys($data);
        $ph   = array_map(function ($c) { return ':' . $c; }, $cols);
        $sql  = 'INSERT INTO ' . self::q($table) . ' (' . implode(', ', array_map([self::class, 'q'], $cols)) . ')'
              . ' VALUES (' . implode(', ', $ph) . ')';
        self::run($sql, $data);
        return (int) self::pdo()->lastInsertId();
    }

    public static function update($table, array $where, array $data)
    {
        $data = self::filterCols($table, $data);
        if (!$data || !$where) {
            return 0;
        }
        $set = [];
        foreach (array_keys($data) as $c) {
            $set[] = self::q($c) . ' = :s_' . $c;
        }
        $cond = [];
        $bind = [];
        foreach ($where as $c => $v) {
            $cond[] = self::q($c) . ' = :w_' . $c;
            $bind['w_' . $c] = $v;
        }
        foreach ($data as $c => $v) {
            $bind['s_' . $c] = $v;
        }
        $sql = 'UPDATE ' . self::q($table) . ' SET ' . implode(', ', $set) . ' WHERE ' . implode(' AND ', $cond);
        return self::run($sql, $bind)->rowCount();
    }

    public static function delete($table, array $where)
    {
        if (!$where) {
            return 0;
        }
        $cond = [];
        $bind = [];
        foreach ($where as $c => $v) {
            $cond[] = self::q($c) . ' = :w_' . $c;
            $bind['w_' . $c] = $v;
        }
        return self::run('DELETE FROM ' . self::q($table) . ' WHERE ' . implode(' AND ', $cond), $bind)->rowCount();
    }

    /** 存在则更新、不存在则插入（按给定唯一列判断） */
    public static function upsert($table, array $data, array $uniqCols)
    {
        $data = self::filterCols($table, $data);
        $cond = [];
        $bind = [];
        foreach ($uniqCols as $c) {
            $cond[] = self::q($c) . ' = :u_' . $c;
            $bind['u_' . $c] = $data[$c];
        }
        $row = self::one('SELECT id FROM ' . self::q($table) . ' WHERE ' . implode(' AND ', $cond), $bind);
        if ($row) {
            self::update($table, ['id' => $row['id']], $data);
            return (int) $row['id'];
        }
        return self::insert($table, $data);
    }

    public static function count($table, array $where = [], $tail = '')
    {
        $cond = [];
        $bind = [];
        foreach ($where as $c => $v) {
            $cond[] = self::q($c) . ' = :w_' . $c;
            $bind['w_' . $c] = $v;
        }
        $sql = 'SELECT COUNT(*) FROM ' . self::q($table)
             . ($cond ? ' WHERE ' . implode(' AND ', $cond) : '')
             . ($tail ? ' ' . $tail : '');
        return (int) self::val($sql, $bind, 0);
    }

    /** 标识符加引号（表名/列名固定来自代码，不来自用户输入） */
    public static function q($name)
    {
        return self::$driver === 'sqlite' ? '"' . $name . '"' : '`' . $name . '`';
    }

    public static function now()
    {
        return date('Y-m-d H:i:s');
    }

    /* ------------------------------------------------------------------
       建表
       ------------------------------------------------------------------ */
    /**
     * 表是否存在。
     *
     * 注意：这里不能用 `SHOW TABLES LIKE ?` —— MySQL 的 SHOW 语句不允许参数占位符，
     * 在 ATTR_EMULATE_PREPARES=false（原生预处理）下会直接报语法错误。
     * 所以统一走 information_schema，最后再补一层「真查一次」的兜底。
     */
    public static function tableExists($table)
    {
        try {
            if (self::$driver === 'sqlite') {
                $r = self::one("SELECT name FROM sqlite_master WHERE type='table' AND name=?", [$table]);
                return !empty($r);
            }
            $n = self::val(
                'SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                [$table],
                0
            );
            if ((int) $n > 0) {
                return true;
            }
        } catch (Throwable $e) {
            // information_schema 读不到（权限受限等）→ 落到下面的兜底
        }
        try {
            self::pdo()->query('SELECT 1 FROM ' . self::q($table) . ' LIMIT 1');
            return true;
        } catch (Throwable $e) {
            return false;
        }
    }

    /** 当前连接到的库名（sqlite 返回文件路径） */
    public static function dbName()
    {
        try {
            if (self::$driver === 'sqlite') {
                return self::$cfg['sqlite_path'] ?? '';
            }
            $n = self::val('SELECT DATABASE()');
            return $n !== null && $n !== false ? (string) $n : (string) (self::$cfg['name'] ?? '');
        } catch (Throwable $e) {
            return (string) (self::$cfg['name'] ?? '');
        }
    }

    /** 列出当前库里的所有表（排查用） */
    public static function tableList()
    {
        try {
            if (self::$driver === 'sqlite') {
                $rows = self::all("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
            } else {
                $rows = self::all(
                    'SELECT TABLE_NAME AS name FROM information_schema.TABLES'
                    . ' WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME'
                );
            }
            return array_values(array_map(function ($r) { return $r['name']; }, $rows));
        } catch (Throwable $e) {
            return [];
        }
    }

    /** 生成全部建表 / 建索引语句（不执行），便于离线核对 SQL */
    public static function schemaSql()
    {
        $out = [];
        foreach (self::$tables as $table => $cols) {
            $defs = [];
            foreach ($cols as $name => $spec) {
                $defs[] = self::colDdl($name, $spec);
            }
            $sql = 'CREATE TABLE IF NOT EXISTS ' . self::q($table) . " (\n  " . implode(",\n  ", $defs) . "\n)";
            if (self::$driver === 'mysql') {
                $sql .= ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
            }
            $out[] = $sql . ';';

            foreach (self::$uniques[$table] ?? [] as $u) {
                $idxName = 'uniq_' . $table . '_' . implode('_', $u);
                $cols2   = implode(', ', array_map([self::class, 'q'], $u));
                $out[] = 'CREATE UNIQUE INDEX ' . self::q($idxName) . ' ON ' . self::q($table) . ' (' . $cols2 . ');';
            }
        }
        foreach (self::$indexes as $table => $list) {
            foreach ($list as $cols2) {
                $idxName = 'idx_' . $table . '_' . implode('_', $cols2);
                $colSql  = implode(', ', array_map([self::class, 'q'], $cols2));
                $out[] = 'CREATE INDEX ' . self::q($idxName) . ' ON ' . self::q($table) . ' (' . $colSql . ');';
            }
        }
        return $out;
    }

    public static function installSchema()
    {
        $created = [];
        foreach (self::$tables as $table => $cols) {
            $defs = [];
            foreach ($cols as $name => $spec) {
                $defs[] = self::colDdl($name, $spec);
            }
            $sql = 'CREATE TABLE IF NOT EXISTS ' . self::q($table) . " (\n  " . implode(",\n  ", $defs) . "\n)";
            if (self::$driver === 'mysql') {
                $sql .= ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
            }
            self::pdo()->exec($sql);
            $created[] = $table;

            // 组合唯一
            foreach (self::$uniques[$table] ?? [] as $u) {
                $idxName = 'uniq_' . $table . '_' . implode('_', $u);
                $cols2   = implode(', ', array_map([self::class, 'q'], $u));
                try {
                    if (self::$driver === 'sqlite') {
                        self::pdo()->exec('CREATE UNIQUE INDEX IF NOT EXISTS ' . self::q($idxName)
                            . ' ON ' . self::q($table) . ' (' . $cols2 . ')');
                    } else {
                        self::pdo()->exec('CREATE UNIQUE INDEX ' . self::q($idxName)
                            . ' ON ' . self::q($table) . ' (' . $cols2 . ')');
                    }
                } catch (Throwable $e) { /* 已存在则忽略 */ }
            }
        }
        // 普通索引
        foreach (self::$indexes as $table => $list) {
            foreach ($list as $cols2) {
                $idxName = 'idx_' . $table . '_' . implode('_', $cols2);
                $colSql  = implode(', ', array_map([self::class, 'q'], $cols2));
                try {
                    if (self::$driver === 'sqlite') {
                        self::pdo()->exec('CREATE INDEX IF NOT EXISTS ' . self::q($idxName)
                            . ' ON ' . self::q($table) . ' (' . $colSql . ')');
                    } else {
                        self::pdo()->exec('CREATE INDEX ' . self::q($idxName)
                            . ' ON ' . self::q($table) . ' (' . $colSql . ')');
                    }
                } catch (Throwable $e) { /* 已存在则忽略 */ }
            }
        }
        return $created;
    }

    private static function colDdl($name, $spec)
    {
        $sqlite = self::$driver === 'sqlite';
        $spec   = trim($spec);
        $parts  = preg_split('/\s+/', $spec);
        $type   = array_shift($parts);
        $mods   = $parts;

        $q = self::q($name);

        if ($type === 'pk' || $type === 'pkbig') {
            return $sqlite
                ? $q . ' INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT'
                : $q . ' ' . ($type === 'pkbig' ? 'BIGINT' : 'INT') . ' UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY';
        }
        if ($type === 'pkstr') {
            return $q . ' VARCHAR(64) NOT NULL PRIMARY KEY';
        }

        $nullable = in_array('null', $mods, true);
        $default  = null;
        $unique   = in_array('unique', $mods, true);

        foreach ($mods as $i => $m) {
            if ($m === 'default') {
                $default = $mods[$i + 1] ?? null;
            }
        }

        // 类型映射
        $base = $type;
        $len  = '';
        if (preg_match('/^(varchar|char)\((\d+)\)$/', $type, $mm)) {
            $base = strtoupper($mm[1]);
            $len  = '(' . $mm[2] . ')';
        } else {
            switch ($type) {
                case 'text':     $base = 'TEXT';  break;
                case 'json':     $base = $sqlite ? 'TEXT' : 'JSON'; break;
                case 'int':      $base = 'INT';   break;
                case 'bigint':   $base = $sqlite ? 'INTEGER' : 'BIGINT'; break;
                case 'tinyint':  $base = $sqlite ? 'INTEGER' : 'TINYINT'; break;
                case 'smallint': $base = $sqlite ? 'INTEGER' : 'SMALLINT'; break;
                case 'double':   $base = 'DOUBLE'; break;
                case 'datetime': $base = 'DATETIME'; break;
                default:         $base = 'TEXT';
            }
        }

        // MySQL 下 TEXT / JSON 不能有默认值 → 一律允许为空，由 PHP 侧兜底
        $noDefault = in_array($base, ['TEXT', 'JSON'], true);
        if ($noDefault) {
            $nullable = true;
            $default  = null;
        }

        $out = $q . ' ' . $base . $len;
        $out .= $nullable ? ' NULL' : ' NOT NULL';

        if ($default !== null) {
            $d = trim($default, '"\'');
            if (is_numeric($d)) {
                $out .= ' DEFAULT ' . $d;
            } else {
                $out .= " DEFAULT '" . str_replace("'", "''", $d) . "'";
            }
        } elseif (!$nullable) {
            // 兜底默认值，避免插入时报"字段没有默认值"
            if ($base === 'DATETIME') {
                $out .= " DEFAULT '1970-01-01 00:00:00'";
            } elseif (in_array($base, ['INT', 'BIGINT', 'TINYINT', 'SMALLINT', 'DOUBLE', 'INTEGER'], true)) {
                $out .= ' DEFAULT 0';
            } else {
                $out .= " DEFAULT ''";
            }
        }

        if ($unique) {
            $out .= ' UNIQUE';
        }
        return $out;
    }

    /* ------------------------------------------------------------------
       自动补列（线上升级用）
       ------------------------------------------------------------------ */

    /** 读出表里已有的列名（小写 => true） */
    public static function existingColumns($table)
    {
        $out = [];
        try {
            if (self::$driver === 'sqlite') {
                $rows = self::all('PRAGMA table_info(' . self::q($table) . ')');
            } else {
                $rows = self::all(
                    'SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS'
                    . ' WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$table]
                );
            }
            foreach ($rows as $r) {
                $out[strtolower($r['name'])] = true;
            }
        } catch (Throwable $e) {
            return [];
        }
        return $out;
    }

    /** 对比定义与实际表结构，把缺的列补上（只加列，不删不改） */
    public static function migrate()
    {
        $added = [];
        self::$lastErrors = [];
        foreach (self::$tables as $table => $cols) {
            if (!self::tableExists($table)) {
                continue;                       // 表都不在，交给 installSchema
            }
            $have = self::existingColumns($table);
            if (!$have) {
                self::$lastErrors[] = $table . '：读不到列信息（可能是账号没有 information_schema 权限）';
                continue;
            }
            foreach ($cols as $name => $spec) {
                if (isset($have[strtolower($name)])) {
                    continue;
                }
                try {
                    self::pdo()->exec('ALTER TABLE ' . self::q($table) . ' ADD COLUMN ' . self::colDdl($name, $spec));
                    $added[] = $table . '.' . $name;
                } catch (Throwable $e) {
                    self::$lastErrors[] = $table . '.' . $name . '：' . $e->getMessage();
                }
            }
        }
        return $added;
    }

    /** 当前仍然缺失的列（表都不存在时记成 table.*） */
    public static function missingColumns()
    {
        $out = [];
        foreach (self::$tables as $table => $cols) {
            if (!self::tableExists($table)) {
                $out[] = $table . '.*';
                continue;
            }
            $have = self::existingColumns($table);
            if (!$have) {
                continue;                       // 读不到就别乱报
            }
            foreach ($cols as $name => $spec) {
                if (!isset($have[strtolower($name)])) {
                    $out[] = $table . '.' . $name;
                }
            }
        }
        return $out;
    }

    /**
     * 只在版本号变化时才真正检查（一次文件读，开销可忽略）。
     * 返回「仍然缺失的列」—— 空数组表示表结构已经是最新的。
     */
    public static function maybeMigrate()
    {
        $root  = defined('GMK_ROOT') ? GMK_ROOT : dirname(__DIR__);
        $stamp = $root . '/data/.schema';
        $want  = (string) self::SCHEMA_VERSION;
        if (@file_get_contents($stamp) === $want) {
            return [];                          // 版本戳对得上，直接跳过
        }

        self::migrate();
        $missing = self::missingColumns();

        // 只有「该补的都补上了」才写版本戳；否则下次请求还会再试一遍
        if (!$missing) {
            if (!is_dir(dirname($stamp))) {
                @mkdir(dirname($stamp), 0777, true);
            }
            @file_put_contents($stamp, $want);
        }
        return $missing;
    }

    /** 最近一次 migrate() 的失败原因 */
    public static $lastErrors = [];
}
