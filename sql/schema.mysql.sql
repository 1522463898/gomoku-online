-- 棋类联机对战平台（五子棋/围棋/中国象棋）  MySQL 8.0 建表语句
-- 由 php tests/dump_schema.php mysql 自动生成，请勿手工修改

CREATE DATABASE IF NOT EXISTS `gomoku` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `gomoku`;

CREATE TABLE IF NOT EXISTS `users` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `username` VARCHAR(32) NULL UNIQUE,
  `password_hash` VARCHAR(255) NULL,
  `nickname` VARCHAR(32) NOT NULL DEFAULT '',
  `is_guest` TINYINT NOT NULL DEFAULT 0,
  `guest_token` CHAR(32) NULL UNIQUE,
  `rating` INT NOT NULL DEFAULT 1200,
  `wins` INT NOT NULL DEFAULT 0,
  `losses` INT NOT NULL DEFAULT 0,
  `draws` INT NOT NULL DEFAULT 0,
  `ai_wins` INT NOT NULL DEFAULT 0,
  `ai_losses` INT NOT NULL DEFAULT 0,
  `games` INT NOT NULL DEFAULT 0,
  `streak` INT NOT NULL DEFAULT 0,
  `best_streak` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  `last_seen` DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sessions` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `token` CHAR(64) NOT NULL DEFAULT '' UNIQUE,
  `user_id` INT NOT NULL DEFAULT 0,
  `ip` VARCHAR(45) NOT NULL DEFAULT '',
  `ua` VARCHAR(160) NOT NULL DEFAULT '',
  `created_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  `expires_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `rooms` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `code` CHAR(6) NOT NULL DEFAULT '' UNIQUE,
  `game` VARCHAR(16) NOT NULL DEFAULT 'gomoku',
  `title` VARCHAR(48) NOT NULL DEFAULT '',
  `host_id` INT NOT NULL DEFAULT 0,
  `black_id` INT NOT NULL DEFAULT 0,
  `white_id` INT NOT NULL DEFAULT 0,
  `black_name` VARCHAR(32) NOT NULL DEFAULT '',
  `white_name` VARCHAR(32) NOT NULL DEFAULT '',
  `ai_side` TINYINT NOT NULL DEFAULT -1,
  `ai_level` TINYINT NOT NULL DEFAULT 2,
  `board_size` TINYINT NOT NULL DEFAULT 15,
  `status` TINYINT NOT NULL DEFAULT 0,
  `turn` TINYINT NOT NULL DEFAULT 0,
  `moves` JSON NULL,
  `move_count` INT NOT NULL DEFAULT 0,
  `winner` TINYINT NOT NULL DEFAULT -1,
  `win_reason` VARCHAR(24) NOT NULL DEFAULT '',
  `win_cells` VARCHAR(64) NOT NULL DEFAULT '',
  `version` INT NOT NULL DEFAULT 0,
  `is_public` TINYINT NOT NULL DEFAULT 1,
  `allow_spectate` TINYINT NOT NULL DEFAULT 1,
  `time_limit` INT NOT NULL DEFAULT 0,
  `turn_started` DATETIME NULL,
  `undo_req` JSON NULL,
  `chat_seq` INT NOT NULL DEFAULT 0,
  `rematch_code` CHAR(6) NULL,
  `rematch_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  `updated_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  `finished_at` DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chats` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `room_id` INT NOT NULL DEFAULT 0,
  `user_id` INT NOT NULL DEFAULT 0,
  `nickname` VARCHAR(32) NOT NULL DEFAULT '',
  `body` VARCHAR(240) NOT NULL DEFAULT '',
  `kind` TINYINT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `presence` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `room_id` INT NOT NULL DEFAULT 0,
  `user_id` INT NOT NULL DEFAULT 0,
  `role` TINYINT NOT NULL DEFAULT 0,
  `last_seen` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `uniq_presence_room_id_user_id` ON `presence` (`room_id`, `user_id`);

CREATE TABLE IF NOT EXISTS `matches` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `room_id` INT NOT NULL DEFAULT 0,
  `black_id` INT NOT NULL DEFAULT 0,
  `white_id` INT NOT NULL DEFAULT 0,
  `black_name` VARCHAR(32) NOT NULL DEFAULT '',
  `white_name` VARCHAR(32) NOT NULL DEFAULT '',
  `winner` TINYINT NOT NULL DEFAULT -1,
  `reason` VARCHAR(24) NOT NULL DEFAULT '',
  `move_count` INT NOT NULL DEFAULT 0,
  `vs_ai` TINYINT NOT NULL DEFAULT 0,
  `ai_level` TINYINT NOT NULL DEFAULT 2,
  `duration` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX `idx_users_is_guest` ON `users` (`is_guest`);

CREATE INDEX `idx_users_rating` ON `users` (`rating`);

CREATE INDEX `idx_users_last_seen` ON `users` (`last_seen`);

CREATE INDEX `idx_sessions_user_id` ON `sessions` (`user_id`);

CREATE INDEX `idx_sessions_expires_at` ON `sessions` (`expires_at`);

CREATE INDEX `idx_rooms_status` ON `rooms` (`status`);

CREATE INDEX `idx_rooms_is_public` ON `rooms` (`is_public`);

CREATE INDEX `idx_rooms_updated_at` ON `rooms` (`updated_at`);

CREATE INDEX `idx_rooms_host_id` ON `rooms` (`host_id`);

CREATE INDEX `idx_chats_room_id_id` ON `chats` (`room_id`, `id`);

CREATE INDEX `idx_presence_room_id` ON `presence` (`room_id`);

CREATE INDEX `idx_presence_last_seen` ON `presence` (`last_seen`);

CREATE INDEX `idx_matches_black_id` ON `matches` (`black_id`);

CREATE INDEX `idx_matches_white_id` ON `matches` (`white_id`);

CREATE INDEX `idx_matches_created_at` ON `matches` (`created_at`);
