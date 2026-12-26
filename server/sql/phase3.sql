-- 阶段3：账号体系补强（用户表扩展 + 邀请码）
-- 全部 IF NOT EXISTS / 幂等，可重复执行

-- 1. 用户表补字段
ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `email`         VARCHAR(128) DEFAULT NULL COMMENT '邮箱（可空，用于找回/通知）' AFTER `display_name`,
  ADD COLUMN IF NOT EXISTS `last_login_at` DATETIME     DEFAULT NULL COMMENT '最近登录时间' AFTER `email`,
  ADD COLUMN IF NOT EXISTS `last_login_ip` VARCHAR(64)  DEFAULT NULL COMMENT '最近登录 IP' AFTER `last_login_at`,
  ADD COLUMN IF NOT EXISTS `invite_code`   VARCHAR(16)  DEFAULT NULL COMMENT '注册时使用的邀请码' AFTER `last_login_ip`,
  ADD COLUMN IF NOT EXISTS `quota_mb`      INT          DEFAULT NULL COMMENT '图片配额覆盖（MB），NULL 用全局默认' AFTER `invite_code`;

-- 2. 邀请码
CREATE TABLE IF NOT EXISTS `invite_codes` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code`        VARCHAR(32)  NOT NULL,
  `max_uses`    INT          NOT NULL DEFAULT 1 COMMENT '可用次数',
  `used_count`  INT          NOT NULL DEFAULT 0 COMMENT '已用次数',
  `expires_at`  DATETIME     DEFAULT NULL COMMENT 'NULL 表示不限期',
  `created_by`  BIGINT UNSIGNED DEFAULT NULL COMMENT '生成者用户ID',
  `note`        VARCHAR(200) DEFAULT NULL COMMENT '备注，比如给谁用',
  `created_at`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_expire` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='注册邀请码';

-- 3. 已有账号的 last_login_at 先按创建时间兜底，便于统计
UPDATE `users` SET `last_login_at` = `created_at` WHERE `last_login_at` IS NULL;
