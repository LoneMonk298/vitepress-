-- 阶段1 迁移：笔迹表、图片表、变更日志
-- 用法：mysql -u<用户> -p < server/sql/phase1.sql
-- 可在已有库上重复执行（全部 IF NOT EXISTS）

USE `lonemonk`;

-- 节点手写笔迹：一个节点一行，多页整体存 JSON（与本地 ink.js 的 {v,w,h,pages,cur} 同构）
CREATE TABLE IF NOT EXISTS `ink_pages` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `owner_id`   BIGINT UNSIGNED NOT NULL,
  `note_key`   VARCHAR(64)  NOT NULL COMMENT '所属导图的 docs.doc_key',
  `node_id`    VARCHAR(64)  NOT NULL COMMENT '导图节点 id',
  `content`    LONGTEXT     NOT NULL COMMENT '{v,w,h,pages:[[stroke]],cur}',
  `rev`        INT UNSIGNED NOT NULL DEFAULT 1,
  `deleted`    TINYINT      NOT NULL DEFAULT 0,
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_owner_node` (`owner_id`,`note_key`,`node_id`),
  KEY `idx_owner_note` (`owner_id`,`note_key`),
  KEY `idx_owner_upd` (`owner_id`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节点手写笔迹';

-- 图片：只存元数据，正文落磁盘 DATA_DIR/imgs/<owner>/<sha前2位>/<sha>.<ext>
CREATE TABLE IF NOT EXISTS `images` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `owner_id`   BIGINT UNSIGNED NOT NULL,
  `sha256`     CHAR(64)     NOT NULL,
  `mime`       VARCHAR(64)  NOT NULL DEFAULT 'image/png',
  `bytes`      INT UNSIGNED NOT NULL DEFAULT 0,
  `w`          INT UNSIGNED DEFAULT NULL,
  `h`          INT UNSIGNED DEFAULT NULL,
  `alias`      VARCHAR(96)  DEFAULT NULL COMMENT '旧版笔记图片 id，兼容 /api/notes/img/<id> 用',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_owner_sha` (`owner_id`,`sha256`),
  UNIQUE KEY `uk_owner_alias` (`owner_id`,`alias`),
  KEY `idx_owner_created` (`owner_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='图片元数据（正文在磁盘）';

-- 变更日志：增量同步的游标来源，客户端只记一个 lastSeq
CREATE TABLE IF NOT EXISTS `changes` (
  `seq`      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `owner_id` BIGINT UNSIGNED NOT NULL,
  `obj_type` VARCHAR(8)   NOT NULL COMMENT 'doc / ink / img',
  `obj_key`  VARCHAR(160) NOT NULL COMMENT 'doc_key 或 note_key::node_id 或 sha256',
  `op`       VARCHAR(8)   NOT NULL COMMENT 'put / del',
  `rev`      INT UNSIGNED NOT NULL DEFAULT 0,
  `at`       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`seq`),
  KEY `idx_owner_seq` (`owner_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='变更日志，供 /api/sync?since= 增量拉取';
