# Database foundation

## Local credentials and migrations

The API and Prisma CLI use separate PostgreSQL credentials:

- `DATABASE_URL` is the API runtime connection. It must use a dedicated `NOBYPASSRLS` role that is neither a superuser nor the owner of tenant tables.
- `MIGRATION_DATABASE_URL` is used by Prisma CLI commands and must connect as the database/schema owner. Never use this URL to start the API.

Create `cmp_dev`, then create a login role without elevated privileges. Run the role creation as a PostgreSQL administrator:

```sql
CREATE ROLE cmp_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
```

Set its password interactively with `\password cmp_runtime` in `psql`. As the migration/database owner, grant runtime access in `cmp_dev`:

```sql
GRANT CONNECT ON DATABASE cmp_dev TO cmp_runtime;
GRANT USAGE ON SCHEMA public TO cmp_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cmp_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE migration_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cmp_runtime;
REVOKE ALL ON TABLE _prisma_migrations FROM cmp_runtime;
```

Replace `migration_owner` with the role that creates the schema objects. Run the schema/table grants while connected to `cmp_dev`; the database-level `CONNECT` grant can be issued from any database. If `_prisma_migrations` has not been created yet, run its `REVOKE` after the first migration.

Set both connection URLs in the ignored `apps/api/.env`. The runtime URL should identify `cmp_runtime`; the migration URL should identify the migration owner. Preserve PostgreSQL URL escaping for special characters. See `apps/api/.env.example` for the expected variable names.

On filesystems that do not enforce Unix file permissions, store the URLs in a private file outside the workspace instead. Set `CMP_API_ENV_FILE` in `apps/api/.env` to its absolute path and restrict the private directory/file to the current user (for example, modes `0700`/`0600`). Both the API and Prisma CLI load this optional environment overlay, with process-level environment variables taking precedence.

The API also requires independent `AUTH_ACCESS_TOKEN_SECRET` and `AUTH_REFRESH_TOKEN_SECRET` values, each at least 32 characters. Generate fresh values (for example, with `openssl rand -hex 48`) and keep them in the same private environment file. Do not use the example placeholders or reuse one key for both token types. In production, replacing either key invalidates the corresponding existing sessions.

Activation and password recovery require SMTP. Configure `SMTP_HOST`, `SMTP_PORT` (465 or 587), and `SMTP_FROM`; configure `SMTP_USER` and `SMTP_PASSWORD` together when the relay requires credentials. SMTP is deliberately not stubbed: registration and recovery return an explicit service error until delivery is configured.

## Authentication and authorization

- Login uses an organization slug plus email because user email addresses are unique per organization, not globally. The public `tenant_directory` contains only organization IDs and slugs and is readable by the runtime role for pre-auth tenant lookup; trigger-managed writes are denied to that role. The resolved ID is then used as the server-owned RLS context.
- Client registration requires a valid property code, always assigns the `CLIENT` role server-side, creates an `INVITED` account and property association, and sends a one-time activation link. `ADMIN`, `MANAGER`, `WORKER`, and `FIELD_WORKER` accounts are organization-invited, not self-registered.
- The first local `ADMIN` may be provisioned with `npm run admin:bootstrap`. It requires an explicit development environment and opt-in flag, refuses to create another Admin when an active one exists, and hashes the locally supplied password. Do not enable or use this bootstrap in production.
- Access and refresh JWTs are set only in HttpOnly cookies; they are not returned in JSON. Browser sessions use `SameSite=Strict`; native Capacitor origins use `SameSite=None; Secure` for cross-origin API requests. Mutating requests require the configured web origin or one of the fixed Capacitor origins.
- Access claims are checked against the current database user, tenant, role, account status, and auth version on every protected request. Refresh tokens rotate, are stored as hashes, and replay revokes the token family. Logout, password reset, and account suspension revoke refresh sessions; suspension/password changes also invalidate existing access tokens.
- Passwords use bcrypt cost 12. Password-reset and activation tokens are random, single-use, expiry-limited, and stored only as SHA-256 hashes. Action links place tokens in URL fragments so they are not sent in HTTP requests or normal server access logs.
- Authentication endpoints have per-IP rate limits using the in-process limiter. A horizontally scaled production deployment should configure a shared rate-limit store and suitable trusted-proxy settings rather than trusting arbitrary forwarded IP headers.
- Protected routes are role-gated and tenant-scoped: the original Super Admin has protected, full organization access, while other Admin accounts receive only their configured grants; Managers can create, review, and deliver complaint bills when the organization billing settings allow it, but cannot change organization billing settings or create/change Admin and Manager accounts; clients see only their associated properties, complaints, violations, and invoices; workers and field workers see and update only their assigned tasks and task history.
- Complaint references are generated by the API and unique within an organization. New organizations receive default complaint categories; clients can choose `LOW`, `NORMAL`, or `HIGH` priority, while administrators may set `URGENT`.
- Complaint status transitions are enforced by the API. Submissions begin in `SUBMITTED`; admins review, assign, reject, verify, close, or reopen; assigned staff can start work and resolve with a required work summary. Billing eligibility is a separate Admin-controlled mark; only completed assignments on `VERIFIED` complaints are invoiceable. Each complaint status transition is written to `TaskHistory` in the same transaction, and client status notifications are persisted in `Notification`.
- Internal administrator remarks are stored separately from status history and are not included in client or staff complaint responses.
- Complaint uploads accept up to five JPEG, PNG, or WebP images per request. `COMPLAINT_MAX_IMAGE_BYTES` configures the per-image limit (5 MiB by default, up to 20 MiB). The server verifies MIME signatures and file extensions, generates storage keys, and stores files under private `COMPLAINT_STORAGE_DIR` (default: `apps/api/uploads` during local API development); PostgreSQL stores metadata only. Before/after maintenance photos also reference the exact task assignment and have a content-hash uniqueness constraint to make retries idempotent. Images are returned through authenticated routes after role/ownership checks. Production deployments should configure private persistent storage with restricted filesystem permissions and backups.
- Organization-level `requireBeforeMaintenancePhoto` and `requireAfterMaintenancePhoto` policies default to `true` and are Admin-configurable. The API requires every configured evidence category and a work summary before a worker can resolve a task; this is enforced independently of the UI.

Run the auth integration suite against a local configured PostgreSQL database:

```sh
CMP_RUN_AUTH_INTEGRATION_TESTS=true npm run test:integration
```

It verifies anonymous denial, wrong-role denial, cross-tenant access denial, property/task ownership, activation/reset token reuse, refresh replay, logout, account suspension, complaint filters and transitions, staff assignment boundaries, internal remark privacy, notifications, secure image upload/retrieval, and monthly billing calculations, invoice idempotency, ownership, PDF/email handling, payment recording, and scheduled generation. The fixtures and uploaded test files are removed after the suite.

Generate and apply the checked-in migrations:

```sh
npm run db:generate
npm run db:validate
npm run db:migrate
npm run db:migrate:status
```

Use `npm run db:migrate:deploy` to apply existing migrations in deployment environments; create new migrations through the development workflow and review the generated SQL before applying them.

## Model and tenant boundaries

All primary keys are UUIDs. `Organization` is the tenant root; tenant-owned records include `organizationId` in their keys/indexes and relations where needed. `ClientProperty` models the many-to-many client/property association. Complaints and violations reference that association so a record cannot pair an unrelated client and property. Mutable entities have `createdAt`/`updatedAt`; history and audit records are append-oriented. Soft-deletable records use `deletedAt`.

The schema includes `User`, `Role`, `Organization`, `Property`, `ClientProfile`, `EmployeeProfile`, `ClientProperty`, `ComplaintCategory`, `Complaint`, `ComplaintAttachment`, `ComplaintRemark`, `TaskAssignment`, `TaskHistory`, `Violation`, `ViolationAttachment`, `Notification`, `RefreshToken`, and `AuditLog`, plus tenant-scoped service categories/prices, billing settings, invoices, invoice items, adjustments, payments, email logs, and scheduled-job records. Invoice lines snapshot the service description, price, and property label; an invoice/period is unique per client and completed assignments are unique across all invoice items. Maintenance evidence reuses `ComplaintAttachment`, adds before/after/evidence categories, task-assignment association, SHA-256 hashes, and an idempotency constraint. Complaint, invoice, payment, and email statuses are represented by PostgreSQL enums. Relevant query indexes, uniqueness constraints, deletion rules, and forced RLS policies are defined in `apps/api/prisma/schema.prisma` and its migrations.

The tenant-directory trigger provisions each new organization with the `ADMIN`, `CLIENT`, `MANAGER`, `WORKER`, and `FIELD_WORKER` roles and the default complaint categories. The role/category provisioning migration also backfills these records for existing active organizations. The role replacement migration maps existing `MAINTENANCE_STAFF` accounts to `WORKER` so existing assignments and user records remain intact.

The migrations enable and force row-level security on tenant tables. Policies compare `organization_id` with the transaction-local PostgreSQL setting `app.current_organization_id`. The API helper `withOrganizationTransaction()` sets this context inside an interactive transaction. Protected repository work must use that transaction and derive its organization ID from verified authentication context. Never accept a tenant ID from an untrusted request body or query string.

RLS is defense in depth, not a replacement for authentication or role authorization. The current auth and protected routes use the restricted runtime role and verified identity; future business routes must follow the same transaction helper and authorization checks. Superusers and table owners can bypass row policies. Keep parameterized Prisma operations and avoid raw SQL built from user input.

Violation attachments remain a metadata-only foundation. Complaint images have a separate private-storage implementation and must not be copied into public application directories.
