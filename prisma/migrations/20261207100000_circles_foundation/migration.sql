-- CreateEnum
CREATE TYPE "circle_visibility" AS ENUM ('public', 'private');

-- CreateEnum
CREATE TYPE "circle_status" AS ENUM ('active', 'archived', 'suspended');

-- CreateEnum
CREATE TYPE "circle_membership_role" AS ENUM ('owner', 'admin', 'member');

-- CreateEnum
CREATE TYPE "circle_membership_status" AS ENUM ('active', 'left', 'removed');

-- CreateEnum
CREATE TYPE "circle_invite_type" AS ENUM ('reusable', 'single_use');

-- CreateTable
CREATE TABLE "circles" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "visibility" "circle_visibility" NOT NULL,
    "status" "circle_status" NOT NULL DEFAULT 'active',
    "owner_id" UUID NOT NULL,
    "language" TEXT,
    "country" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "circles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "circle_memberships" (
    "id" UUID NOT NULL,
    "circle_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "circle_membership_role" NOT NULL DEFAULT 'member',
    "status" "circle_membership_status" NOT NULL DEFAULT 'active',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "circle_memberships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "circle_memberships_left_at_matches_status" CHECK (
        ("status" = 'active' AND "left_at" IS NULL)
        OR ("status" <> 'active' AND "left_at" IS NOT NULL)
    )
);

-- CreateTable
CREATE TABLE "circle_invites" (
    "id" UUID NOT NULL,
    "circle_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "type" "circle_invite_type" NOT NULL,
    "expires_at" TIMESTAMP(3),
    "max_uses" INTEGER,
    "use_count" INTEGER NOT NULL DEFAULT 0,
    "revoked_at" TIMESTAMP(3),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "circle_invites_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "circle_invites_positive_max_uses" CHECK ("max_uses" IS NULL OR "max_uses" > 0),
    CONSTRAINT "circle_invites_nonnegative_use_count" CHECK ("use_count" >= 0),
    CONSTRAINT "circle_invites_single_use_limit" CHECK (
        "type" <> 'single_use' OR "max_uses" IS NULL OR "max_uses" = 1
    )
);

-- CreateIndex
CREATE INDEX "circles_owner_id_idx" ON "circles"("owner_id");

-- CreateIndex
CREATE INDEX "circles_visibility_status_created_at_idx" ON "circles"("visibility", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "circle_memberships_one_user_per_circle" ON "circle_memberships"("circle_id", "user_id");

-- CreateIndex
CREATE INDEX "circle_memberships_user_id_status_joined_at_idx" ON "circle_memberships"("user_id", "status", "joined_at");

-- CreateIndex
CREATE INDEX "circle_memberships_circle_id_status_joined_at_idx" ON "circle_memberships"("circle_id", "status", "joined_at");

-- CreateIndex
CREATE UNIQUE INDEX "circle_invites_code_hash_key" ON "circle_invites"("code_hash");

-- CreateIndex
CREATE INDEX "circle_invites_circle_id_revoked_at_expires_at_idx" ON "circle_invites"("circle_id", "revoked_at", "expires_at");

-- AddForeignKey
ALTER TABLE "circles" ADD CONSTRAINT "circles_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_memberships" ADD CONSTRAINT "circle_memberships_circle_id_fkey" FOREIGN KEY ("circle_id") REFERENCES "circles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_memberships" ADD CONSTRAINT "circle_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_invites" ADD CONSTRAINT "circle_invites_circle_id_fkey" FOREIGN KEY ("circle_id") REFERENCES "circles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "circle_invites" ADD CONSTRAINT "circle_invites_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
