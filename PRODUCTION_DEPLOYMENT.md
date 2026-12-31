# CMP Production Deployment

This guide reflects the current npm-workspace monorepo:

- API: Express 5, TypeScript, Prisma 7, `@prisma/adapter-pg`
- Database: PostgreSQL (Neon)
- Web: React, TypeScript, Vite
- Mobile: Capacitor 7 / Android

The current branch includes an additive RBAC migration: it enforces one original Super Admin globally and narrows the default `ADMIN` role grants to dashboard viewing. The original Super Admin retains full access through the existing protected identity flag. Migrations must be deployed with Prisma; never reset the production database.

## 1. Neon database and connection URLs

Create or select the production Neon project/database. In Neon’s connection details, use two different connection strings:

- `DATABASE_URL`: choose the **pooled** endpoint and the `cmp_runtime` role. The runtime role must not own tables, be a superuser, or have `BYPASSRLS`.
- `MIGRATION_DATABASE_URL`: choose the **direct (non-pooled)** endpoint and a migration-owner role that can create/alter the application schema. Do not use this connection for the running API.

Use Neon’s TLS-enabled connection strings (`sslmode=require`). Keep both URLs in Render’s secret environment settings. Never put either URL in frontend variables or source control.

### Create the restricted runtime role

In Neon SQL Editor, connected to the target database as a database administrator/migration owner, run this **once**:

```sql
CREATE ROLE cmp_runtime
  LOGIN
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOINHERIT
  NOBYPASSRLS;

ALTER ROLE cmp_runtime
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOINHERIT
  NOBYPASSRLS;

GRANT CONNECT ON DATABASE cmp_production TO cmp_runtime;
GRANT USAGE ON SCHEMA public TO cmp_runtime;
REVOKE CREATE ON SCHEMA public FROM cmp_runtime;
```

Replace `cmp_production` with the actual database name. Then set the `cmp_runtime` password in Neon’s role management UI; do not put a real password into SQL Editor query history. Select `cmp_runtime` when copying the pooled connection string for `DATABASE_URL`.

Before applying migrations, configure default table privileges for the role that will create migration objects. Replace `migration_owner` with the actual owner role used by `MIGRATION_DATABASE_URL`:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE migration_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO cmp_runtime;
```

After the initial migrations have created the tables, run:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO cmp_runtime;

GRANT SELECT ON TABLE public.tenant_directory TO cmp_runtime;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.tenant_directory FROM cmp_runtime;
```

The tenant directory is intentionally read-only to the runtime role; database triggers maintain it. The schema uses UUID primary keys rather than serial sequences. The application does not need access to Prisma’s migration history table, so revoke it after migrations have created it:

```sql
REVOKE ALL ON TABLE public._prisma_migrations FROM cmp_runtime;
```

The migration owner must own the application objects (or have equivalent migration rights); the runtime role must not. Tenant RLS is forced by the migrations and relies on the API’s transaction-local organization context. Keep the runtime role `NOBYPASSRLS` and never run the API with the migration-owner URL. The SQL grants are for application data operations and are not a replacement for backend role/ownership checks.

## 2. Environment variables

Configure these in Render’s **Environment** settings. Do not check in real values.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Set to `production`. |
| `PORT` | Render assigns this automatically; the API listens on it. |
| `DATABASE_URL` | Pooled Neon URL for `cmp_runtime`; API-only runtime access. |
| `MIGRATION_DATABASE_URL` | Direct Neon URL for migration owner; used by Prisma CLI and Render pre-deploy only. |
| `AUTH_ACCESS_TOKEN_SECRET` | Private signing key for short-lived access JWTs; generate a random value of at least 32 characters. |
| `AUTH_REFRESH_TOKEN_SECRET` | A separate private signing key for refresh JWTs; at least 32 characters. |
| `WEB_ORIGIN` | Comma-separated exact browser origins, with the primary web frontend first. No paths or trailing routes. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | SMTP relay settings. Activation, invitations, password recovery, and invoice email require a working relay. |
| `SMTP_USER`, `SMTP_PASSWORD` | Optional SMTP credentials; configure both or neither. |
| `COMPLAINT_STORAGE_DIR` | Private persistent directory for complaint/violation evidence. |
| `BILLING_STORAGE_DIR` | Private persistent directory for billing attachments. |

The API validates the production database URL, web origin, and both JWT secrets on startup. It logs invalid variable **names**, not their values. `MIGRATION_DATABASE_URL` is intentionally not required by the running API; Prisma CLI requires it when generating the client or deploying migrations. SMTP is optional at startup, but email-dependent workflows return an explicit service error until SMTP is configured.

The API example file contains placeholders only: [`apps/api/.env.example`](./apps/api/.env.example). Local secret files are ignored by Git (`.env`, `.env.*`), except `.env.example`.

## 3. CORS, web, and Capacitor origins

The actual Capacitor configuration sets `androidScheme: "https"`, so the Android WebView origin is **`https://localhost`**. The API explicitly allows that origin and `capacitor://localhost` for the configured iOS scheme. The local Vite development origin is `http://localhost:5173`.

For a Render web frontend, set `WEB_ORIGIN` to its exact HTTPS origin, for example:

```text
https://cmp-web.onrender.com
```

For multiple deployed web frontends, comma-separate exact origins, with the primary frontend first:

```text
https://cmp-web.onrender.com,https://portal.example.com
```

Do not add paths, wildcards, or `*`. Native Capacitor origins are a fixed allowlist in the API and do not need to be added to `WEB_ORIGIN`. Local development keeps its own `WEB_ORIGIN=http://localhost:5173` in the ignored local API env file; do not add localhost to production unless there is a deliberate operational need.

Express CORS allows credentials, the API’s supported HTTP methods, and `Accept`, `Authorization`, `Content-Type`, and `X-Request-Id` headers. Preflights are handled by the CORS middleware. CORS is not authorization: protected routes still require backend authentication, role/permission checks, ownership checks, and tenant RLS.

The app uses HttpOnly cookie authentication, not bearer tokens in browser storage. Browser cookies are `SameSite=Strict`; deploy the web app and API under the same site (ideally separate subdomains of one custom domain) and verify login/refresh cookies in the target browser. Native requests use secure `SameSite=None` cookies. Do not weaken cookie policy to work around a cross-site deployment without adding and testing appropriate CSRF defenses.

## 4. Render API service

Push the source to the connected Git provider first. Create a Render **Web Service** from the repository:

- Runtime: Node
- Branch: `main` (or your deployment branch)
- Root Directory: blank (repository root; this is a monorepo)
- Build Command:

  ```bash
  npm ci --include=dev && npm run build --workspace=@cmp/contracts && npm run prisma:generate --workspace=@cmp/api && npm run build --workspace=@cmp/api
  ```

- Pre-Deploy Command (available on Render paid web services):

  ```bash
  npm run db:migrate:deploy
  ```

  Configure `MIGRATION_DATABASE_URL` as a Render secret so the Prisma 7 config can load it for client generation and migrations. This command applies checked-in migrations only; it does not reset the database.

- Start Command:

  ```bash
  npm run start --workspace=@cmp/api
  ```

The server listens on `0.0.0.0:$PORT`. Configure the Render health check path as `/api/ready`. `/api/health` is a liveness endpoint; `/api/ready` reports whether the runtime database connection is ready and returns no credentials or connection details.

If the Render plan does not provide a pre-deploy command, apply migrations from a secure environment where `MIGRATION_DATABASE_URL` is set privately:

```bash
npm run db:migrate:status
npm run db:migrate:deploy
```

Do not put a connection URL directly in shell history or run `prisma migrate reset` against production.

### Persistent file storage

Complaint images and billing attachments are written to private local directories, not PostgreSQL. Render’s ordinary filesystem is ephemeral. Attach persistent storage and set both storage variables to paths under its mount, or move these files to a durable private object store before production. Do not serve either directory as public web assets.

### Initial Super Admin (only if not already provisioned)

Use the existing one-time create-only bootstrap only after migrations are complete. Supply your own `SUPER_ADMIN_NAME`, `SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_EMAIL`, and `SUPER_ADMIN_INITIAL_PASSWORD` through a secure one-off environment; set `CMP_ENABLE_SUPER_ADMIN_BOOTSTRAP=true` only for this operation, then remove the one-time variables and disable the opt-in. The script checks for an original Super Admin globally and serializes concurrent invocations with a PostgreSQL advisory lock. Do not create demo users or put credentials in this document.

## AWS Lambda alternative

The API includes separate handlers for API Gateway HTTP API and EventBridge:

- API Gateway HTTP API handler: `apps/api/dist/lambda.handler`
- Scheduled billing handler: `apps/api/dist/billing-event.handler`
- Runtime: Node.js 22.x

Keep the Render `server.ts` deployment unchanged if Render remains in use; do not use it as a Lambda handler because it opens a listener and starts a process-local cron. The scheduled billing handler runs the same idempotent billing service separately. Configure an EventBridge schedule of `rate(10 minutes)` to preserve the current scheduler cadence and configure that function with the same production environment variables and pooled runtime database URL. Allow EventBridge to retry failed invocations.

Build from the repository root:

```bash
npm ci
npm run build --workspace=@cmp/contracts
npm run build --workspace=@cmp/api
```

On an Amazon Linux 2023 CodeBuild environment with Node.js 22.x, create the Lambda ZIP from the built workspace outputs and production dependencies:

```bash
STAGE_DIR="$(mktemp -d)"
ZIP_PATH="$(pwd)/cmp-api.zip"
mkdir -p "$STAGE_DIR/apps/api" "$STAGE_DIR/packages/contracts"
cp package.json package-lock.json "$STAGE_DIR/"
cp apps/api/package.json "$STAGE_DIR/apps/api/"
cp -R apps/api/dist "$STAGE_DIR/apps/api/"
cp packages/contracts/package.json "$STAGE_DIR/packages/contracts/"
cp -R packages/contracts/dist "$STAGE_DIR/packages/contracts/"
(cd "$STAGE_DIR" && npm ci --omit=dev \
  --workspace=@cmp/api --workspace=@cmp/contracts \
  --include-workspace-root=false)
(cd "$STAGE_DIR" && zip -qr "$ZIP_PATH" apps packages node_modules)
```

This archive preserves the workspace paths expected by the built handlers. Upload the same artifact to the API and billing functions, setting each function’s handler as listed above.

Create an API Gateway **HTTP API** with a `$default` stage and an `ANY /{proxy+}` route integrated with the API Lambda. Add a root `ANY /` route if desired. Set a 28-second Lambda timeout, adequate memory, and reserved concurrency consistent with Neon’s connection capacity. Use the API Gateway invoke URL as the frontend API base:

```text
VITE_API_BASE_URL=https://<api-id>.execute-api.<region>.amazonaws.com/api
```

Set API Gateway CORS to the exact deployed frontend origin plus the required Capacitor origins (`https://localhost` for Android and `capacitor://localhost` where iOS is used), and the API’s allowed methods and headers. Keep the same origin list in `WEB_ORIGIN`; API Gateway CORS does not replace Express CORS or backend authorization. Store production secrets in Lambda’s protected configuration or retrieve them from AWS Secrets Manager; never put them in the build artifact or frontend variables. Keep `MIGRATION_DATABASE_URL` in the migration/deployment environment only, not either Lambda runtime.

Lambda’s `/tmp` filesystem is ephemeral and each execution environment is isolated. This application currently stores complaint/violation evidence and billing attachments on local disk, so durable upload/download behavior is **not production-ready on Lambda** until those storage paths use durable private object storage (such as S3) or another persistent service. Do not treat Lambda local storage as persistent. The Render persistent-disk guidance above applies only to Render.

## 5. Frontend and API URL

The web API client reads `VITE_API_BASE_URL`. This value is compiled into the frontend and is public; it must contain only the API’s HTTPS base URL, never database URLs, JWT secrets, or SMTP credentials.

For a separate Render Static Site:

- Root Directory: blank
- Build Command:

  ```bash
  npm ci && npm run build --workspace=@cmp/contracts && npm run build --workspace=@cmp/web
  ```

- Publish Directory: `apps/web/dist`
- Environment variable:

  ```text
  VITE_API_BASE_URL=https://<your-api-service>.onrender.com/api
  ```

Set the corresponding actual frontend origin in the API service’s `WEB_ORIGIN`.

For AWS Lambda, use the API Gateway invoke URL shown above for `VITE_API_BASE_URL`; rebuild and redeploy the frontend after changing it.

For local browser development, [`apps/web/.env.example`](./apps/web/.env.example) uses `/api`, and Vite proxies it to `http://localhost:5000`. The Android emulator’s existing development fallback is `http://10.0.2.2:5000/api`; a deployed Android build must override it with the HTTPS production API URL.

## 6. Database migration workflow

Before the new global Super Admin index is deployed, inspect the existing accounts using the migration-owner connection:

```sql
SELECT id, organization_id, email
FROM public.users
WHERE is_original_super_admin = true
ORDER BY organization_id, id;
```

The migration intentionally fails if this returns more than one row; it never deletes or selects an account automatically. Resolve any duplicates through an authorized, reviewed operational procedure before deployment. Applying this migration also removes default module grants from non-original `ADMIN` role accounts; the protected original Super Admin retains full access, and that identity can explicitly grant additional Admin permissions afterward.

For a new migration, use the project’s development migration workflow and review the generated SQL before committing:

```bash
npm run db:validate
npm run db:migrate
npm run db:migrate:status
```

Deploy already-created migrations only with:

```bash
npm run db:migrate:deploy
```

Never reset production, delete real records, or edit an already-applied migration to change its effect. Runtime and migration connection URLs are separate by design: Prisma 7 reads the direct migration URL in [`apps/api/prisma.config.ts`](./apps/api/prisma.config.ts); the API’s Prisma PostgreSQL adapter reads the pooled runtime URL from `DATABASE_URL`.

## 7. Android build with production API

The production API URL must be present at Vite build time. From the repository root:

```bash
VITE_API_BASE_URL=https://<your-api-service>.onrender.com/api npm run mobile:sync
```

To rebuild the project’s current debug APK with that API URL:

```bash
VITE_API_BASE_URL=https://<your-api-service>.onrender.com/api npm run mobile:apk
```

`mobile:apk` produces a debug APK. A distributable release requires a securely configured Android signing key; do not commit the keystore or passwords. Rebuild and distribute a new APK after changing the API URL because Capacitor packages the web assets and URL into the app.

## 8. Verify deployment

After the API deploys, check:

```bash
curl -i https://<your-api-service>.onrender.com/api/health
curl -i https://<your-api-service>.onrender.com/api/ready
```

Expect `/api/health` to return `200` and `/api/ready` to return `200` with database status `connected`. A `503` readiness response means the runtime database URL or its network/role grants need attention.

Test login, refresh, logout, and one authorized API request from the deployed web app and Android app. In browser developer tools, confirm the API sends credentialed CORS headers only for the configured frontend and that secure HttpOnly cookies are set and sent. Also verify a disallowed web origin receives no `Access-Control-Allow-Origin` header.

## 9. Troubleshooting

- **API exits with invalid environment configuration:** check the named variable(s) in Render. The API intentionally does not print their values.
- **Prisma generate/migrate says `MIGRATION_DATABASE_URL` is missing:** add the direct migration URL to the Render service environment before build/pre-deploy.
- **Migration cannot create or alter objects:** use the direct endpoint and a migration owner with schema rights; do not grant those rights to `cmp_runtime`.
- **Readiness is `503`:** confirm `DATABASE_URL` uses the pooled runtime role, TLS is enabled, and that role has table grants and has not bypassed RLS.
- **Login works locally but not in the deployed browser:** verify exact `WEB_ORIGIN`, shared-site cookie deployment, HTTPS, credentialed requests, and browser cookie settings.
- **Android cannot reach the API:** rebuild after setting `VITE_API_BASE_URL` to the public HTTPS API URL; do not use the emulator-only `10.0.2.2` fallback for a release.
- **Lambda rejects requests or times out:** confirm the configured API Gateway payload format is HTTP API v2, the route targets `apps/api/dist/lambda.handler`, the function has the production environment, and its timeout/concurrency are appropriate.
- **Lambda scheduled invoices are not generated:** confirm EventBridge targets `apps/api/dist/billing-event.handler`, has the intended ten-minute schedule and invocation permission, and inspect the function’s sanitized logs.
- **Lambda uploads disappear or downloads fail after a cold start:** local files are ephemeral; move upload storage to durable private storage before relying on those workflows in Lambda.
- **Uploads disappear after deploy/restart:** configure persistent private storage or durable object storage.
- **Activation/recovery emails fail:** configure all required SMTP host/port/from values and both SMTP credentials when authentication is required.

