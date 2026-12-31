CREATE TYPE "OneTimeTokenPurpose" AS ENUM ('ACCOUNT_ACTIVATION', 'PASSWORD_RESET');

ALTER TABLE "users"
ADD COLUMN "auth_version" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "refresh_tokens"
ADD COLUMN "token_family_id" UUID;

UPDATE "refresh_tokens"
SET "token_family_id" = gen_random_uuid()
WHERE "token_family_id" IS NULL;

ALTER TABLE "refresh_tokens"
ALTER COLUMN "token_family_id" SET NOT NULL;

CREATE INDEX "refresh_tokens_organization_id_token_family_id_revoked_at_idx"
ON "refresh_tokens"("organization_id", "token_family_id", "revoked_at");

CREATE TABLE "one_time_tokens" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" CHAR(64) NOT NULL,
  "purpose" "OneTimeTokenPurpose" NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "consumed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "one_time_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "one_time_tokens_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "one_time_tokens_organization_id_user_id_fkey"
    FOREIGN KEY ("organization_id", "user_id") REFERENCES "users"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "one_time_tokens_token_hash_key" ON "one_time_tokens"("token_hash");
CREATE INDEX "one_time_tokens_organization_id_user_id_purpose_expires_at_idx"
ON "one_time_tokens"("organization_id", "user_id", "purpose", "expires_at");

CREATE TABLE "tenant_directory" (
  "organization_id" UUID NOT NULL,
  "slug" VARCHAR(80) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tenant_directory_pkey" PRIMARY KEY ("organization_id"),
  CONSTRAINT "tenant_directory_slug_key" UNIQUE ("slug"),
  CONSTRAINT "tenant_directory_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "organizations" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "tenant_directory" ("organization_id", "slug")
SELECT "id", "slug" FROM "organizations" WHERE "deleted_at" IS NULL;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;

CREATE FUNCTION public.sync_tenant_directory()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.tenant_directory WHERE organization_id = OLD.id;
    RETURN OLD;
  END IF;

  INSERT INTO public.tenant_directory (organization_id, slug)
  VALUES (NEW.id, NEW.slug)
  ON CONFLICT (organization_id)
  DO UPDATE SET slug = EXCLUDED.slug;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.sync_tenant_directory() FROM PUBLIC;

CREATE TRIGGER organizations_sync_tenant_directory
AFTER INSERT OR UPDATE OF slug ON "organizations"
FOR EACH ROW EXECUTE FUNCTION public.sync_tenant_directory();

CREATE TRIGGER organizations_delete_tenant_directory
AFTER DELETE ON "organizations"
FOR EACH ROW EXECUTE FUNCTION public.sync_tenant_directory();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cmp_runtime') THEN
    EXECUTE 'GRANT SELECT ON TABLE public.tenant_directory TO cmp_runtime';
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON TABLE public.tenant_directory FROM cmp_runtime';
  END IF;
END
$$;

ALTER TABLE "one_time_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "one_time_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "one_time_tokens"
USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);
