UPDATE "role_permissions" rp
SET "granted" = true,
    "updated_at" = CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p
  ON (p."module", p."action") IN (
    ('BILLING', 'CREATE'),
    ('BILLING', 'EDIT'),
    ('INVOICE_VERIFICATION', 'APPROVE'),
    ('INVOICE_DELIVERY', 'MANAGE')
  )
WHERE rp."organization_id" = r."organization_id"
  AND rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."code" = 'MANAGER';

CREATE OR REPLACE FUNCTION public.provision_role_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    INSERT INTO public.role_permissions
        ("id", "organization_id", "role_id", "permission_id", "granted", "created_at", "updated_at")
    SELECT gen_random_uuid(), NEW.organization_id, NEW.id, p."id",
        CASE
            WHEN NEW."code" = 'ADMIN' THEN
                p."module" = 'DASHBOARD' AND p."action" = 'VIEW'
            WHEN NEW."code" = 'MANAGER' THEN (p."module", p."action") IN (
                ('DASHBOARD', 'VIEW'),
                ('CLIENTS', 'VIEW'), ('EMPLOYEES', 'VIEW'), ('EMPLOYEES', 'EDIT'),
                ('COMPLAINTS', 'VIEW'), ('COMPLAINTS', 'CREATE'), ('COMPLAINTS', 'EDIT'),
                ('ASSIGNMENTS', 'VIEW'), ('ASSIGNMENTS', 'ASSIGN'), ('ASSIGNMENTS', 'EDIT'),
                ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
                ('BILLING', 'VIEW'), ('BILLING', 'CREATE'), ('BILLING', 'EDIT'),
                ('INVOICE_VERIFICATION', 'APPROVE'), ('INVOICE_DELIVERY', 'MANAGE'),
                ('VIOLATIONS', 'VIEW'),
                ('REPORTS', 'VIEW'), ('REPORTS', 'EXPORT'), ('NOTIFICATIONS', 'VIEW')
            )
            WHEN NEW."code" = 'WORKER' THEN (p."module", p."action") IN (
                ('DASHBOARD', 'VIEW'), ('ASSIGNMENTS', 'VIEW'),
                ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
                ('MAINTENANCE_TASKS', 'CREATE'), ('BILLING', 'VIEW'), ('BILLING', 'CREATE'),
                ('NOTIFICATIONS', 'VIEW')
            )
            WHEN NEW."code" = 'FIELD_WORKER' THEN (p."module", p."action") IN (
                ('DASHBOARD', 'VIEW'), ('ASSIGNMENTS', 'VIEW'),
                ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
                ('MAINTENANCE_TASKS', 'CREATE'), ('BILLING', 'VIEW'),
                ('VIOLATIONS', 'VIEW'), ('VIOLATIONS', 'CREATE'), ('VIOLATIONS', 'EDIT'),
                ('NOTIFICATIONS', 'VIEW')
            )
            WHEN NEW."code" = 'CLIENT' THEN (p."module", p."action") IN (
                ('DASHBOARD', 'VIEW'), ('CLIENTS', 'VIEW'),
                ('COMPLAINTS', 'VIEW'), ('COMPLAINTS', 'CREATE'),
                ('BILLING', 'VIEW'), ('VIOLATIONS', 'VIEW'), ('VIOLATIONS', 'CREATE'),
                ('NOTIFICATIONS', 'VIEW')
            )
            ELSE false
        END,
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM public.permissions p
    ON CONFLICT ("organization_id", "role_id", "permission_id") DO NOTHING;
    RETURN NEW;
END
$$;
