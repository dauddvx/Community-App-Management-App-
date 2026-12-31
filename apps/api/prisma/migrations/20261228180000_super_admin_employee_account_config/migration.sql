ALTER TYPE "UserStatus" ADD VALUE 'INVITATION_REVOKED';
ALTER TYPE "OneTimeTokenPurpose" ADD VALUE 'EMAIL_CHANGE';

ALTER TABLE "users"
  ADD COLUMN "username" VARCHAR(80),
  ADD COLUMN "pending_email" VARCHAR(320),
  ADD COLUMN "is_original_super_admin" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "users_organization_id_username_key"
  ON "users"("organization_id", "username");

CREATE UNIQUE INDEX "users_organization_id_pending_email_key"
  ON "users"("organization_id", "pending_email");

CREATE UNIQUE INDEX "users_single_original_super_admin_key"
  ON "users"("is_original_super_admin")
  WHERE "is_original_super_admin" = true;
