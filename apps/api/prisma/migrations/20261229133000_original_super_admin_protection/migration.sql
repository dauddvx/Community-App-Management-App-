CREATE UNIQUE INDEX "users_one_original_super_admin_per_org"
    ON "users" ("organization_id")
    WHERE "is_original_super_admin" = true;

CREATE FUNCTION public.protect_original_super_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."is_original_super_admin" THEN
            RAISE EXCEPTION 'The original Super Admin cannot be deleted.'
                USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD."is_original_super_admin" AND (
        NEW."is_original_super_admin" IS DISTINCT FROM true OR
        NEW."role_id" IS DISTINCT FROM OLD."role_id" OR
        NEW."status" IS DISTINCT FROM OLD."status" OR
        NEW."deleted_at" IS DISTINCT FROM OLD."deleted_at"
    ) THEN
        RAISE EXCEPTION 'The original Super Admin cannot be demoted, suspended, or deleted.'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.protect_original_super_admin() FROM PUBLIC;

CREATE TRIGGER users_protect_original_super_admin
    BEFORE UPDATE OR DELETE ON "users"
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_original_super_admin();
