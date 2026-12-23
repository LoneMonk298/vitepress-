-- Lonemonk 同步服务建库脚本（MySQL 8.0+ / 8.4）
-- 用法：node server/scripts/init-db.mjs   或   mysql -uroot -p < server/sql/schema.sql
-- 说明：三张表够用。多用户通过 docs.owner_id 区分，将来开放注册不用改表结构。

CREATE DATABASE IF NOT EXISTS `lonemonk`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

USE `lonemonk`;

-- 账号
CREATE TABLE IF NOT EXISTS `users` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username`      VARCHAR(64)  NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL COMMENT 'scrypt$N$r$p$salt$hash',
  `display_name`  VARCHAR(64)  DEFAULT NULL,
  `role`          VARCHAR(16)  NOT NULL DEFAULT 'user' COMMENT 'admin / user',
  `status`        TINYINT      NOT NULL DEFAULT 1 COMMENT '1 正常 0 禁用',
  `created_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账号';

-- 会话（不透明 token，只存 SHA-256，可随时吊销）
CREATE TABLE IF NOT EXISTS `sessions` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`      BIGINT UNSIGNED NOT NULL,
  `token_hash`   CHAR(64)     NOT NULL,
  `ua`           VARCHAR(255) DEFAULT NULL,
  `ip`           VARCHAR(64)  DEFAULT NULL,
  `expires_at`   DATETIME     NOT NULL,
  `last_seen_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_token` (`token_hash`),
  KEY `idx_user_expire` (`user_id`, `expires_at`),
  CONSTRAINT `fk_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='登录会话';

-- 文档（一篇导图章节 = 一行；rev 做乐观锁）
CREATE TABLE IF NOT EXISTS `docs` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `owner_id`   BIGINT UNSIGNED NOT NULL,
  `doc_key`    VARCHAR(64)  NOT NULL COMMENT '章节标识，如 0-1 / 3-8 / study-table',
  `kind`       VARCHAR(32)  NOT NULL DEFAULT 'mindmap' COMMENT 'mindmap / study / 其他',
  `title`      VARCHAR(200) NOT NULL DEFAULT '',
  `content`    LONGTEXT     NOT NULL COMMENT 'MindElixir {nodeData} 的 JSON 文本',
  `rev`        INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '版本号，每次写入 +1',
  `deleted`    TINYINT      NOT NULL DEFAULT 0 COMMENT '软删除墓碑，保证对端能删掉',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_owner_doc` (`owner_id`, `doc_key`),
  KEY `idx_owner_kind` (`owner_id`, `kind`, `deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='导图/学习表文档';
