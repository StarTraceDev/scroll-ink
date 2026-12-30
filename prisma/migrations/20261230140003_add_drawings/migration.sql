-- CreateEnum
CREATE TYPE "DrawingStatus" AS ENUM ('draft', 'published');

-- CreateTable
CREATE TABLE "drawings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "scene" JSONB NOT NULL,
    "svg_path" VARCHAR(255),
    "thumbnail_path" VARCHAR(255),
    "status" "DrawingStatus" NOT NULL DEFAULT 'draft',
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "drawings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "drawings_slug_key" ON "drawings"("slug");

-- CreateIndex
CREATE INDEX "drawings_status_updated_at_idx" ON "drawings"("status", "updated_at");

-- AddForeignKey
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
