<?php
/**
 * 离线导出建表语句（不连接数据库）。
 *   php tests/dump_schema.php mysql   > sql/schema.mysql.sql
 *   php tests/dump_schema.php sqlite  > sql/schema.sqlite.sql
 */
require __DIR__ . '/../lib/db.php';

$driver = $argv[1] ?? 'mysql';
DB::init(['driver' => $driver]);

$head = $driver === 'mysql'
    ? "-- 棋类联机对战平台（五子棋/围棋/中国象棋）  MySQL 8.0 建表语句\n"
      . "-- 由 php tests/dump_schema.php mysql 自动生成，请勿手工修改\n\n"
      . "CREATE DATABASE IF NOT EXISTS `gomoku` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n"
      . "USE `gomoku`;\n\n"
    : "-- 棋类联机对战平台  SQLite 建表语句（本地开发用）\n\n";

echo $head . implode("\n\n", DB::schemaSql()) . "\n";
