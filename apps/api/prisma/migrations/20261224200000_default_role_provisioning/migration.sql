ALTER TABLE "organizations" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "roles" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "roles" ("id", "organization_id", "code", "name", "created_at", "updated_at")
SELECT gen_random_uuid(), organization."id", role_seed."code"::"RoleCode", role_seed."name", now(), now()
FROM "organizations" AS organization
CROSS JOIN (
  VALUES
    ('ADMIN', 'Administrator'),
    ('CLIENT', 'Client'),
    ('MAINTENANCE_STAFF', 'Maintenance staff')
) AS role_seed("code", "name")
WHERE organization."deleted_at" IS NULL
ON CONFLICT ("organization_id", "code") DO NOTHING;

ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;

DROP TRIGGER organizations_sync_tenant_directory ON "organizations";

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

  RETURN NEW;
END
$$;

CREATE TRIGGER organizations_sync_tenant_directory
AFTER INSERT OR UPDATE OF slug, deleted_at ON "organizations"
FOR EACH ROW EXECUTE FUNCTION public.sync_tenant_directory();
