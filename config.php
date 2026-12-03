<?php
/**
 * 五子棋联机对战系统 —— 配置文件
 *
 * 数据库默认使用 MySQL 8.0（生产环境）。
 * 如果本机暂时没有 MySQL，可以把 driver 改成 sqlite 先跑起来（零依赖，单文件数据库）。
 */

return [
    'db' => [
        // mysql | sqlite
        'driver' => 'mysql',

        // ---- MySQL 8.0 配置 ----
        'host'    => '127.0.0.1',
        'port'    => 3306,
        'name'    => 'wzq',
        'user'    => 'wzq',
        'pass'    => 'wzq',
        'charset' => 'utf8mb4',

        // ---- SQLite 配置（driver=sqlite 时生效）----
        'sqlite_path' => __DIR__ . '/data/gomoku.sqlite',
    ],

    'app' => [
        'name'     => '五子棋 · 联机对战',
        'timezone' => 'Asia/Shanghai',

        // 打开后接口会返回详细错误（排查问题时很有用，上线建议设 false）
        'debug'    => true,

        // 长轮询最长挂起秒数。0 表示关闭长轮询（退化为 1 秒短轮询）
        'poll_timeout' => 20,

        // 服务端轮询检查间隔（毫秒）。越小延迟越低，但数据库查询更频繁。
        // 80~150 是比较合适的区间；共享主机上 PHP 进程吃紧时调到 200~300。
        'poll_interval_ms' => 120,

        // 允许游客直接开始对局（不注册）
        'guest_enabled' => true,

        // 单局落子限时（秒），0 表示不限时
        'time_limit' => 0,

        // 房间闲置多久自动关闭（秒）：超过这个时间没有落子就关掉房间。
        // 等待中的房间也适用（没人来就自动散）。0 表示不自动关闭。
        'idle_limit' => 600,

        // 观战开关（全局，房间可再单独设置）
        'spectate_enabled' => true,
    ],
];
