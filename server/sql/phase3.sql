-- 阶段3：账号体系补强（用户表扩展 + 邀请码）
-- MySQL 8.0 不支持 ALTER TABLE ... ADD COLUMN IF NOT EXISTS，
-- 这里用 information_schema 判断 + 动态 SQL，重复执行安全。
-- 用法：mysql -u<用户> -p lonemonk < sql/phase3.sql

USE `lonemonk`;

-- 1. 用户表补字段（逐个判断，已存在就跳过）
SET @c := (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'email');
SET @s := IF(@c = 0,
  'ALTER TABLE `users` ADD COLUMN `email` VARCHAR(128) DEFAULT NULL COMMENT ''邮箱（可空，用于找回/通知）'' AFTER `display_name`',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'last_login_at');
SET @s := IF(@c = 0,
  'ALTER TABLE `users` ADD COLUMN `last_login_at` DATETIME DEFAULT NULL COMMENT ''最近登录时间'' AFTER `email`',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'last_login_ip');
SET @s := IF(@c = 0,
  'ALTER TABLE `users` ADD COLUMN `last_login_ip` VARCHAR(64) DEFAULT NULL COMMENT ''最近登录 IP'' AFTER `last_login_at`',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'invite_code');
SET @s := IF(@c = 0,
  'ALTER TABLE `users` ADD COLUMN `invite_code` VARCHAR(16) DEFAULT NULL COMMENT ''注册时使用的邀请码'' AFTER `last_login_ip`',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'quota_mb');
SET @s := IF(@c = 0,
  'ALTER TABLE `users` ADD COLUMN `quota_mb` INT DEFAULT NULL COMMENT ''图片配额覆盖（MB），NULL 用全局默认'' AFTER `invite_code`',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. 邀请码
CREATE TABLE IF NOT EXISTS `invite_codes` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code`       VARCHAR(32)  NOT NULL,
  `max_uses`   INT          NOT NULL DEFAULT 1 COMMENT '可用次数',
  `used_count` INT          NOT NULL DEFAULT 0 COMMENT '已用次数',
  `expires_at` DATETIME     DEFAULT NULL COMMENT 'NULL 表示不限期',
  `created_by` BIGINT UNSIGNED DEFAULT NULL COMMENT '生成者用户ID',
  `note`       VARCHAR(200) DEFAULT NULL COMMENT '备注，比如给谁用',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_expire` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='注册邀请码';

-- 3. 老账号的 last_login_at 先用创建时间兜底（只补空值）
UPDATE `users` SET `last_login_at` = `created_at` WHERE `last_login_at` IS NULL;
