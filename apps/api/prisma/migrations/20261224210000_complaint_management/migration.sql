CREATE TYPE "ComplaintAttachmentKind" AS ENUM ('SUBMISSION', 'RESOLUTION');

ALTER TABLE "complaints"
  ADD COLUMN "reference" VARCHAR(32);

UPDATE "complaints"
SET "reference" = 'CMP-' || to_char("created_at", 'YYYY') || '-' || upper(substr(replace("id"::text, '-', ''), 1, 12));

ALTER TABLE "complaints"
  ALTER COLUMN "reference" SET NOT NULL;

CREATE UNIQUE INDEX "complaints_organization_id_reference_key"
  ON "complaints"("organization_id", "reference");
CREATE INDEX "complaints_organization_id_created_at_idx"
  ON "complaints"("organization_id", "created_at");

ALTER TABLE "complaint_attachments"
  ADD COLUMN "kind" "ComplaintAttachmentKind" NOT NULL DEFAULT 'SUBMISSION';

CREATE TABLE "complaint_remarks" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "complaint_id" UUID NOT NULL,
  "author_user_id" UUID NOT NULL,
  "body" VARCHAR(4000) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "complaint_remarks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "complaint_remarks_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "complaint_remarks_organization_id_complaint_id_fkey"
    FOREIGN KEY ("organization_id", "complaint_id")
    REFERENCES "complaints"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "complaint_remarks_organization_id_author_user_id_fkey"
    FOREIGN KEY ("organization_id", "author_user_id")
    REFERENCES "users"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "complaint_remarks_organization_id_complaint_id_created_at_idx"
  ON "complaint_remarks"("organization_id", "complaint_id", "created_at");

ALTER TABLE "complaint_remarks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "complaint_remarks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "complaint_remarks"
  USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);

ALTER TABLE "organizations" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "complaint_categories" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "complaint_categories" (
  "id", "organization_id", "name", "slug", "created_at", "updated_at"
)
SELECT
  gen_random_uuid(),
  organization."id",
  category_seed."name",
  category_seed."slug",
  now(),
  now()
FROM "organizations" AS organization
CROSS JOIN (
  VALUES
    ('Plumbing', 'plumbing'),
    ('Electrical', 'electrical'),
    ('Elevator and lift', 'elevator-lift'),
    ('Heating and cooling', 'heating-cooling'),
    ('Cleaning', 'cleaning'),
    ('Security', 'security'),
    ('Other', 'other')
) AS category_seed("name", "slug")
WHERE organization."deleted_at" IS NULL
ON CONFLICT ("organization_id", "slug") DO NOTHING;

ALTER TABLE "complaint_categories" FORCE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS organizations_sync_tenant_directory ON "organizations";

CREATE OR REPLACE FUNCTION public.sync_tenant_directory()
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
  IF NEW.deleted_at IS NOT NULL THEN
    DELETE FROM public.tenant_directory WHERE organization_id = NEW.id;
    RETURN NEW;
  END IF;

  INSERT INTO public.tenant_directory (organization_id, slug)
  VALUES (NEW.id, NEW.slug)
  ON CONFLICT (organization_id)
  DO UPDATE SET slug = EXCLUDED.slug;

  INSERT INTO public.roles (id, organization_id, code, name, created_at, updated_at)
  VALUES
    (gen_random_uuid(), NEW.id, 'ADMIN', 'Administrator', now(), now()),
    (gen_random_uuid(), NEW.id, 'CLIENT', 'Client', now(), now()),
    (gen_random_uuid(), NEW.id, 'MAINTENANCE_STAFF', 'Maintenance staff', now(), now())
  ON CONFLICT (organization_id, code) DO NOTHING;

  INSERT INTO public.complaint_categories (id, organization_id, name, slug, created_at, updated_at)
  VALUES
    (gen_random_uuid(), NEW.id, 'Plumbing', 'plumbing', now(), now()),
    (gen_random_uuid(), NEW.id, 'Electrical', 'electrical', now(), now()),
    (gen_random_uuid(), NEW.id, 'Elevator and lift', 'elevator-lift', now(), now()),
    (gen_random_uuid(), NEW.id, 'Heating and cooling', 'heating-cooling', now(), now()),
    (gen_random_uuid(), NEW.id, 'Cleaning', 'cleaning', now(), now()),
    (gen_random_uuid(), NEW.id, 'Security', 'security', now(), now()),
    (gen_random_uuid(), NEW.id, 'Other', 'other', now(), now())
  ON CONFLICT (organization_id, slug) DO NOTHING;

  RETURN NEW;
END
$$;

CREATE TRIGGER organizations_sync_tenant_directory
AFTER INSERT OR UPDATE OF slug, deleted_at ON "organizations"
FOR EACH ROW EXECUTE FUNCTION public.sync_tenant_directory();
