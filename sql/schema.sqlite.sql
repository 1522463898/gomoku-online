-- 棋类联机对战平台  SQLite 建表语句（本地开发用）

CREATE TABLE IF NOT EXISTS "users" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "username" VARCHAR(32) NULL UNIQUE,
  "password_hash" VARCHAR(255) NULL,
  "nickname" VARCHAR(32) NOT NULL DEFAULT '',
  "is_guest" INTEGER NOT NULL DEFAULT 0,
  "guest_token" CHAR(32) NULL UNIQUE,
  "rating" INT NOT NULL DEFAULT 1200,
  "wins" INT NOT NULL DEFAULT 0,
  "losses" INT NOT NULL DEFAULT 0,
  "draws" INT NOT NULL DEFAULT 0,
  "ai_wins" INT NOT NULL DEFAULT 0,
  "ai_losses" INT NOT NULL DEFAULT 0,
  "games" INT NOT NULL DEFAULT 0,
  "streak" INT NOT NULL DEFAULT 0,
  "best_streak" INT NOT NULL DEFAULT 0,
  "created_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  "last_seen" DATETIME NULL
);

CREATE TABLE IF NOT EXISTS "sessions" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "token" CHAR(64) NOT NULL DEFAULT '' UNIQUE,
  "user_id" INT NOT NULL DEFAULT 0,
  "ip" VARCHAR(45) NOT NULL DEFAULT '',
  "ua" VARCHAR(160) NOT NULL DEFAULT '',
  "created_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  "expires_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
);

CREATE TABLE IF NOT EXISTS "rooms" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "code" CHAR(6) NOT NULL DEFAULT '' UNIQUE,
  "game" VARCHAR(16) NOT NULL DEFAULT 'gomoku',
  "title" VARCHAR(48) NOT NULL DEFAULT '',
  "host_id" INT NOT NULL DEFAULT 0,
  "black_id" INT NOT NULL DEFAULT 0,
  "white_id" INT NOT NULL DEFAULT 0,
  "black_name" VARCHAR(32) NOT NULL DEFAULT '',
  "white_name" VARCHAR(32) NOT NULL DEFAULT '',
  "ai_side" INTEGER NOT NULL DEFAULT -1,
  "ai_level" INTEGER NOT NULL DEFAULT 2,
  "board_size" INTEGER NOT NULL DEFAULT 15,
  "status" INTEGER NOT NULL DEFAULT 0,
  "turn" INTEGER NOT NULL DEFAULT 0,
  "moves" TEXT NULL,
  "move_count" INT NOT NULL DEFAULT 0,
  "winner" INTEGER NOT NULL DEFAULT -1,
  "win_reason" VARCHAR(24) NOT NULL DEFAULT '',
  "win_cells" VARCHAR(64) NOT NULL DEFAULT '',
  "version" INT NOT NULL DEFAULT 0,
  "is_public" INTEGER NOT NULL DEFAULT 1,
  "allow_spectate" INTEGER NOT NULL DEFAULT 1,
  "time_limit" INT NOT NULL DEFAULT 0,
  "turn_started" DATETIME NULL,
  "undo_req" TEXT NULL,
  "chat_seq" INT NOT NULL DEFAULT 0,
  "rematch_code" CHAR(6) NULL,
  "rematch_at" DATETIME NULL,
  "created_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  "updated_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00',
  "finished_at" DATETIME NULL
);

CREATE TABLE IF NOT EXISTS "chats" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "room_id" INT NOT NULL DEFAULT 0,
  "user_id" INT NOT NULL DEFAULT 0,
  "nickname" VARCHAR(32) NOT NULL DEFAULT '',
  "body" VARCHAR(240) NOT NULL DEFAULT '',
  "kind" INTEGER NOT NULL DEFAULT 0,
  "created_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
);

CREATE TABLE IF NOT EXISTS "presence" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "room_id" INT NOT NULL DEFAULT 0,
  "user_id" INT NOT NULL DEFAULT 0,
  "role" INTEGER NOT NULL DEFAULT 0,
  "last_seen" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
);

CREATE UNIQUE INDEX "uniq_presence_room_id_user_id" ON "presence" ("room_id", "user_id");

CREATE TABLE IF NOT EXISTS "matches" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "room_id" INT NOT NULL DEFAULT 0,
  "black_id" INT NOT NULL DEFAULT 0,
  "white_id" INT NOT NULL DEFAULT 0,
  "black_name" VARCHAR(32) NOT NULL DEFAULT '',
  "white_name" VARCHAR(32) NOT NULL DEFAULT '',
  "winner" INTEGER NOT NULL DEFAULT -1,
  "reason" VARCHAR(24) NOT NULL DEFAULT '',
  "move_count" INT NOT NULL DEFAULT 0,
  "vs_ai" INTEGER NOT NULL DEFAULT 0,
  "ai_level" INTEGER NOT NULL DEFAULT 2,
  "duration" INT NOT NULL DEFAULT 0,
  "created_at" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'
);

CREATE INDEX "idx_users_is_guest" ON "users" ("is_guest");

CREATE INDEX "idx_users_rating" ON "users" ("rating");

CREATE INDEX "idx_users_last_seen" ON "users" ("last_seen");

CREATE INDEX "idx_sessions_user_id" ON "sessions" ("user_id");

CREATE INDEX "idx_sessions_expires_at" ON "sessions" ("expires_at");

CREATE INDEX "idx_rooms_status" ON "rooms" ("status");

CREATE INDEX "idx_rooms_is_public" ON "rooms" ("is_public");

CREATE INDEX "idx_rooms_updated_at" ON "rooms" ("updated_at");

CREATE INDEX "idx_rooms_host_id" ON "rooms" ("host_id");

CREATE INDEX "idx_chats_room_id_id" ON "chats" ("room_id", "id");

CREATE INDEX "idx_presence_room_id" ON "presence" ("room_id");

CREATE INDEX "idx_presence_last_seen" ON "presence" ("last_seen");

CREATE INDEX "idx_matches_black_id" ON "matches" ("black_id");

CREATE INDEX "idx_matches_white_id" ON "matches" ("white_id");

CREATE INDEX "idx_matches_created_at" ON "matches" ("created_at");
