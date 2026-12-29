-- ===========================================================================
-- 初始迁移：数据层全量建表（对应 docs/04-数据库设计.md）
--
-- 本文件由 `prisma migrate dev --create-only` 生成后人工补齐三类对象：
--   1. pg_trgm 扩展（GIN gin_trgm_ops 依赖）；
--   2. posts.search_vector 的 GENERATED ALWAYS 生成列表达式；
--   3. 部分索引（带 WHERE 条件）与 GIN 索引。
-- 后两类 Prisma Schema 无法表达，后续新增迁移必须 --create-only 后人工审阅，
-- 避免自动生成的迁移把这些对象当成「多余对象」删除。
-- 说明：gen_random_uuid() 自 PostgreSQL 13 起为内置函数，无需 pgcrypto 扩展。
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('draft', 'scheduled', 'published', 'archived');

-- CreateEnum
CREATE TYPE "CommentStatus" AS ENUM ('pending', 'approved', 'spam', 'rejected');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('admin', 'author');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(120) NOT NULL,
    "password_hash" VARCHAR(100) NOT NULL,
    "display_name" VARCHAR(50) NOT NULL,
    "avatar_url" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'author',
    "totp_secret" VARCHAR(64),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(40) NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "description" VARCHAR(200),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tags" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(30) NOT NULL,
    "slug" VARCHAR(40) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "posts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "summary" VARCHAR(300),
    "content" TEXT NOT NULL,
    "content_html" TEXT,
    "cover_url" TEXT,
    "category_id" UUID,
    "author_id" UUID NOT NULL,
    "status" "PostStatus" NOT NULL DEFAULT 'draft',
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "allow_comment" BOOLEAN NOT NULL DEFAULT true,
    "reading_time" INTEGER NOT NULL DEFAULT 0,
    "word_count" INTEGER NOT NULL DEFAULT 0,
    "view_count" BIGINT NOT NULL DEFAULT 0,
    "comment_count" INTEGER NOT NULL DEFAULT 0,
    "like_count" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),
    -- 全文检索向量：标题权重 A、摘要 B、正文 C，由数据库自动维护
    "search_vector" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce("title", '')), 'A') ||
        setweight(to_tsvector('simple', coalesce("summary", '')), 'B') ||
        setweight(to_tsvector('simple', coalesce("content", '')), 'C')
    ) STORED,

    CONSTRAINT "posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_tags" (
    "post_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,

    CONSTRAINT "post_tags_pkey" PRIMARY KEY ("post_id","tag_id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "post_id" UUID NOT NULL,
    "parent_id" UUID,
    "author_name" VARCHAR(40) NOT NULL,
    "author_email" VARCHAR(120) NOT NULL,
    "author_site" VARCHAR(200),
    "content" TEXT NOT NULL,
    "content_html" TEXT NOT NULL,
    "status" "CommentStatus" NOT NULL DEFAULT 'pending',
    "ip_hash" VARCHAR(64),
    "user_agent" VARCHAR(255),
    "is_admin" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "filename" VARCHAR(200) NOT NULL,
    "storage_key" VARCHAR(300) NOT NULL,
    "url" TEXT NOT NULL,
    "mime_type" VARCHAR(60) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "thumb_url" TEXT,
    "hash" VARCHAR(64),
    "uploaded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_media" (
    "post_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,

    CONSTRAINT "post_media_pkey" PRIMARY KEY ("post_id","media_id")
);

-- CreateTable
CREATE TABLE "post_stats_daily" (
    "post_id" UUID NOT NULL,
    "stat_date" DATE NOT NULL,
    "pv" BIGINT NOT NULL DEFAULT 0,
    "uv" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "post_stats_daily_pkey" PRIMARY KEY ("post_id","stat_date")
);

-- CreateTable
CREATE TABLE "site_stats_daily" (
    "stat_date" DATE NOT NULL,
    "pv" BIGINT NOT NULL DEFAULT 0,
    "uv" BIGINT NOT NULL DEFAULT 0,
    "new_comments" INTEGER NOT NULL DEFAULT 0,
    "new_posts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "site_stats_daily_pkey" PRIMARY KEY ("stat_date")
);

-- CreateTable
CREATE TABLE "traffic_daily" (
    "stat_date" DATE NOT NULL,
    "referer_host" VARCHAR(120) NOT NULL DEFAULT '(direct)',
    "device_type" VARCHAR(20) NOT NULL DEFAULT 'desktop',
    "pv" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "traffic_daily_pkey" PRIMARY KEY ("stat_date","referer_host","device_type")
);

-- CreateTable
CREATE TABLE "post_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "post_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "content" TEXT NOT NULL,
    "editor_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "user_agent" VARCHAR(255),
    "ip_hash" VARCHAR(64),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" VARCHAR(60) NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "subscribers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(120) NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "confirm_token" VARCHAR(64),
    "unsub_token" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscribers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "redirects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "from_path" VARCHAR(200) NOT NULL,
    "to_path" VARCHAR(200) NOT NULL,
    "status" SMALLINT NOT NULL DEFAULT 301,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "redirects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID,
    "action" VARCHAR(40) NOT NULL,
    "target_id" VARCHAR(64),
    "payload" JSONB,
    "ip_hash" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "categories_name_key" ON "categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "tags_name_key" ON "tags"("name");

-- CreateIndex
CREATE UNIQUE INDEX "tags_slug_key" ON "tags"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "posts_slug_key" ON "posts"("slug");

-- CreateIndex
CREATE INDEX "idx_post_tags_tag" ON "post_tags"("tag_id");

-- CreateIndex
CREATE INDEX "idx_comments_parent" ON "comments"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_storage_key_key" ON "media"("storage_key");

-- CreateIndex
CREATE INDEX "idx_stats_daily_date" ON "post_stats_daily"("stat_date" DESC);

-- CreateIndex
CREATE INDEX "idx_traffic_date" ON "traffic_daily"("stat_date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "subscribers_email_key" ON "subscribers"("email");

-- CreateIndex
CREATE UNIQUE INDEX "redirects_from_path_key" ON "redirects"("from_path");

-- CreateIndex
CREATE INDEX "idx_audit_created" ON "audit_logs"("created_at" DESC);

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_stats_daily" ADD CONSTRAINT "post_stats_daily_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_revisions" ADD CONSTRAINT "post_revisions_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_revisions" ADD CONSTRAINT "post_revisions_editor_id_fkey" FOREIGN KEY ("editor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- 以下索引 Prisma Schema 无法表达（部分索引 / GIN + pg_trgm），由本迁移手写维护。
-- 建索引依据见 docs/04-数据库设计.md 第 4 节：每条都对应一个真实查询场景，
-- 没有对应查询的字段一律不加索引，避免写放大。
-- ===========================================================================

-- 文章列表：只索引「已发布且未删除」，列表页与归档页按发布时间倒序取
CREATE INDEX "idx_posts_published" ON "posts"("published_at" DESC)
  WHERE "status" = 'published' AND "deleted_at" IS NULL;

-- 分类页：分类内按发布时间倒序
CREATE INDEX "idx_posts_category" ON "posts"("category_id", "published_at" DESC)
  WHERE "status" = 'published' AND "deleted_at" IS NULL;

-- 后台文章列表：按状态筛选 + 最近修改优先（含草稿，排除已删除）
CREATE INDEX "idx_posts_status_updated" ON "posts"("status", "updated_at" DESC)
  WHERE "deleted_at" IS NULL;

-- 首页置顶：置顶优先，同置顶状态下按发布时间倒序
CREATE INDEX "idx_posts_pinned" ON "posts"("is_pinned" DESC, "published_at" DESC)
  WHERE "status" = 'published' AND "deleted_at" IS NULL;

-- 热门文章排行：按浏览量取 Top N
CREATE INDEX "idx_posts_hot" ON "posts"("view_count" DESC)
  WHERE "status" = 'published' AND "deleted_at" IS NULL;

-- 全文检索：search_vector 生成列的 GIN 索引
CREATE INDEX "idx_posts_search" ON "posts" USING GIN ("search_vector");

-- 中文标题模糊匹配兜底：tsvector 的 simple 分词对中文切分不友好，短词走 trigram
CREATE INDEX "idx_posts_title_trgm" ON "posts" USING GIN ("title" gin_trgm_ops);

-- 媒体库按文件名模糊搜索
CREATE INDEX "idx_media_filename_trgm" ON "media" USING GIN ("filename" gin_trgm_ops);

-- 评论审核队列：后台只看待审，队列长度远小于全表
CREATE INDEX "idx_comments_pending" ON "comments"("created_at" DESC)
  WHERE "status" = 'pending';

-- 文章详情页评论：只取已通过且未删除，顺序按时间正序
CREATE INDEX "idx_comments_post" ON "comments"("post_id", "created_at" ASC)
  WHERE "status" = 'approved' AND "deleted_at" IS NULL;

-- 鉴权：定位某用户的有效刷新令牌，已撤销的不进索引
CREATE INDEX "idx_refresh_user" ON "refresh_tokens"("user_id")
  WHERE "revoked_at" IS NULL;
