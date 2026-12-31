CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "module" VARCHAR(80) NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "permissions_module_action_check" CHECK ("module" IN (
        'DASHBOARD', 'CLIENTS', 'EMPLOYEES', 'COMPLAINTS', 'ASSIGNMENTS',
        'MAINTENANCE_TASKS', 'BILLING', 'INVOICE_VERIFICATION', 'INVOICE_DELIVERY',
        'VIOLATIONS', 'FINE_APPROVAL', 'REPORTS', 'NOTIFICATIONS',
        'ORGANIZATION_SETTINGS', 'ACCESS_CONTROL'
    )),
    CONSTRAINT "permissions_action_check" CHECK ("action" IN (
        'VIEW', 'CREATE', 'EDIT', 'DELETE', 'APPROVE', 'ASSIGN', 'VERIFY', 'EXPORT', 'MANAGE'
    ))
);

CREATE TABLE "role_permissions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "granted" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "role_permissions_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "role_permissions_organization_id_role_id_fkey"
        FOREIGN KEY ("organization_id", "role_id") REFERENCES "roles"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "role_permissions_permission_id_fkey"
        FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "user_permission_overrides" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "granted_by_user_id" UUID NOT NULL,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "user_permission_overrides_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_permission_overrides_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_permission_overrides_organization_id_user_id_fkey"
        FOREIGN KEY ("organization_id", "user_id") REFERENCES "users"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_permission_overrides_organization_id_granted_by_user_id_fkey"
        FOREIGN KEY ("organization_id", "granted_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "user_permission_overrides_permission_id_fkey"
        FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "permissions_module_action_key" ON "permissions"("module", "action");
CREATE INDEX "permissions_module_idx" ON "permissions"("module");
CREATE UNIQUE INDEX "role_permissions_organization_id_role_id_permission_id_key"
    ON "role_permissions"("organization_id", "role_id", "permission_id");
CREATE INDEX "role_permissions_organization_id_role_id_granted_idx"
    ON "role_permissions"("organization_id", "role_id", "granted");
CREATE UNIQUE INDEX "user_permission_overrides_organization_id_user_id_permission_id_key"
    ON "user_permission_overrides"("organization_id", "user_id", "permission_id");
CREATE INDEX "user_permission_overrides_organization_id_user_id_expires_at_idx"
    ON "user_permission_overrides"("organization_id", "user_id", "expires_at");
CREATE INDEX "user_permission_overrides_organization_id_granted_by_user_id_created_at_idx"
    ON "user_permission_overrides"("organization_id", "granted_by_user_id", "created_at");

ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "role_permissions"
    USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
    WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);
ALTER TABLE "user_permission_overrides" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "user_permission_overrides"
    USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
    WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);

INSERT INTO "permissions" ("id", "module", "action", "description")
SELECT gen_random_uuid(), module, action, initcap(replace(module, '_', ' ')) || ' · ' || initcap(action)
FROM (VALUES
    ('DASHBOARD'), ('CLIENTS'), ('EMPLOYEES'), ('COMPLAINTS'), ('ASSIGNMENTS'),
    ('MAINTENANCE_TASKS'), ('BILLING'), ('INVOICE_VERIFICATION'), ('INVOICE_DELIVERY'),
    ('VIOLATIONS'), ('FINE_APPROVAL'), ('REPORTS'), ('NOTIFICATIONS'),
    ('ORGANIZATION_SETTINGS'), ('ACCESS_CONTROL')
) AS modules(module)
CROSS JOIN (VALUES
    ('VIEW'), ('CREATE'), ('EDIT'), ('DELETE'), ('APPROVE'), ('ASSIGN'), ('VERIFY'), ('EXPORT'), ('MANAGE')
) AS actions(action);

INSERT INTO "role_permissions" ("id", "organization_id", "role_id", "permission_id", "granted", "updated_at")
SELECT gen_random_uuid(), r."organization_id", r."id", p."id", grants.granted, CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p ON true
JOIN LATERAL (
    SELECT CASE
        WHEN r."code" = 'ADMIN' THEN true
        WHEN r."code" = 'MANAGER' THEN (p."module", p."action") IN (
            ('DASHBOARD', 'VIEW'),
            ('CLIENTS', 'VIEW'), ('EMPLOYEES', 'VIEW'), ('EMPLOYEES', 'EDIT'),
            ('COMPLAINTS', 'VIEW'), ('COMPLAINTS', 'CREATE'), ('COMPLAINTS', 'EDIT'),
            ('ASSIGNMENTS', 'VIEW'), ('ASSIGNMENTS', 'ASSIGN'), ('ASSIGNMENTS', 'EDIT'),
            ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
            ('BILLING', 'VIEW'), ('VIOLATIONS', 'VIEW'),
            ('REPORTS', 'VIEW'), ('REPORTS', 'EXPORT'), ('NOTIFICATIONS', 'VIEW')
        )
        WHEN r."code" = 'WORKER' THEN (p."module", p."action") IN (
            ('DASHBOARD', 'VIEW'), ('ASSIGNMENTS', 'VIEW'),
            ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
            ('MAINTENANCE_TASKS', 'CREATE'), ('BILLING', 'VIEW'), ('NOTIFICATIONS', 'VIEW')
        )
        WHEN r."code" = 'FIELD_WORKER' THEN (p."module", p."action") IN (
            ('DASHBOARD', 'VIEW'), ('ASSIGNMENTS', 'VIEW'),
            ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
            ('MAINTENANCE_TASKS', 'CREATE'), ('BILLING', 'VIEW'),
            ('VIOLATIONS', 'VIEW'), ('VIOLATIONS', 'CREATE'), ('VIOLATIONS', 'EDIT'),
            ('NOTIFICATIONS', 'VIEW')
        )
        WHEN r."code" = 'CLIENT' THEN (p."module", p."action") IN (
            ('DASHBOARD', 'VIEW'), ('CLIENTS', 'VIEW'), ('COMPLAINTS', 'VIEW'), ('COMPLAINTS', 'CREATE'),
            ('BILLING', 'VIEW'), ('VIOLATIONS', 'VIEW'), ('NOTIFICATIONS', 'VIEW')
        )
        ELSE false
    END AS granted
) grants ON true;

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
            WHEN NEW."code" = 'ADMIN' THEN true
            WHEN NEW."code" = 'MANAGER' THEN (p."module", p."action") IN (
                ('DASHBOARD', 'VIEW'),
                ('CLIENTS', 'VIEW'), ('EMPLOYEES', 'VIEW'), ('EMPLOYEES', 'EDIT'),
                ('COMPLAINTS', 'VIEW'), ('COMPLAINTS', 'CREATE'), ('COMPLAINTS', 'EDIT'),
                ('ASSIGNMENTS', 'VIEW'), ('ASSIGNMENTS', 'ASSIGN'), ('ASSIGNMENTS', 'EDIT'),
                ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
                ('BILLING', 'VIEW'), ('VIOLATIONS', 'VIEW'),
                ('REPORTS', 'VIEW'), ('REPORTS', 'EXPORT'), ('NOTIFICATIONS', 'VIEW')
            )
            WHEN NEW."code" = 'WORKER' THEN (p."module", p."action") IN (
                ('DASHBOARD', 'VIEW'), ('ASSIGNMENTS', 'VIEW'),
                ('MAINTENANCE_TASKS', 'VIEW'), ('MAINTENANCE_TASKS', 'EDIT'),
                ('MAINTENANCE_TASKS', 'CREATE'), ('BILLING', 'VIEW'), ('NOTIFICATIONS', 'VIEW')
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
                ('BILLING', 'VIEW'), ('VIOLATIONS', 'VIEW'), ('NOTIFICATIONS', 'VIEW')
            )
            ELSE false
        END,
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM public.permissions p
    ON CONFLICT ("organization_id", "role_id", "permission_id") DO NOTHING;
    RETURN NEW;
END
$$;

CREATE TRIGGER roles_provision_permissions
AFTER INSERT ON "roles"
FOR EACH ROW EXECUTE FUNCTION public.provision_role_permissions();
