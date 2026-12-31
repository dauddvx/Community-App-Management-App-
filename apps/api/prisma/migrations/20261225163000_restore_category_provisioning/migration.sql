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
    (gen_random_uuid(), NEW.id, 'MANAGER', 'Manager', now(), now()),
    (gen_random_uuid(), NEW.id, 'WORKER', 'Worker', now(), now()),
    (gen_random_uuid(), NEW.id, 'FIELD_WORKER', 'Field worker', now(), now())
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
