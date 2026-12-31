-- Tenant policies fail closed unless a trusted organization scope is set
-- inside a transaction by the server.
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "organization_tenant_isolation" ON "organizations"
USING ("id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
WITH CHECK ("id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);

DO $$
DECLARE
  tenant_table TEXT;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'roles',
    'users',
    'properties',
    'client_profiles',
    'employee_profiles',
    'client_properties',
    'complaint_categories',
    'complaints',
    'complaint_attachments',
    'task_assignments',
    'task_histories',
    'violations',
    'violation_attachments',
    'notifications',
    'refresh_tokens',
    'audit_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = nullif(current_setting(''app.current_organization_id'', true), '''')::uuid) WITH CHECK (organization_id = nullif(current_setting(''app.current_organization_id'', true), '''')::uuid)',
      tenant_table
    );
  END LOOP;
END
$$;
