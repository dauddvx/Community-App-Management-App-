# Community Maintenance Portal

CMP is a TypeScript npm-workspace monorepo with a React/Vite web client, Express API, shared Zod contracts, and Prisma/PostgreSQL foundation. Local development uses a locally installed PostgreSQL service; Docker and other containers are not used.

For Neon, Render, production environment variables, web/API origins, and Android build instructions, see [PRODUCTION_DEPLOYMENT.md](./PRODUCTION_DEPLOYMENT.md).

## Requirements

- Node.js 20.19 or later
- npm 10 or later
- PostgreSQL 14 or later, running locally

## Local setup

1. Install dependencies from the workspace root:

   ```sh
   npm install
   ```

2. Create a local PostgreSQL database if it does not already exist:

   ```sh
   createdb cmp_dev
   ```

   If your local PostgreSQL setup uses a different role, password, port, or authentication method, use those values in the connection URL below.

3. Configure PostgreSQL credentials:

   ```sh
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env
   ```

   `DATABASE_URL` must use a dedicated runtime role that is not a superuser or table owner; row-level security cannot protect tenant data from those privileged roles. `MIGRATION_DATABASE_URL` is used only by Prisma CLI commands and must connect as the database/schema owner. Create the runtime role and grant its table privileges as described in [docs/database.md](./docs/database.md). Generate independent JWT signing secrets and configure SMTP for activation and password-recovery mail. If your workspace filesystem does not enforce private file permissions, keep database URLs and signing secrets in a user-private file outside the workspace and set `CMP_API_ENV_FILE` in `apps/api/.env` to that file's path. Do not use the migration credentials to run the API.

4. Generate the Prisma client and apply the database migrations:

   ```sh
   npm run db:generate
   npm run db:validate
   npm run db:migrate
   ```

   To enable local client registration, seed the default community and sample properties into a localhost development database:

   ```sh
   CMP_ENABLE_LOCAL_REGISTRATION_SEED=true npm run local:seed-registration
   ```

   This command is development-only, requires a localhost database and explicit opt-in, and never overwrites existing community or property data. For testing, use property code `LOCAL-COM-001` with Commercial, `LOCAL-RES-001` with Residential, or `LOCAL-MIX-001` with Mixed use.

5. Start both applications:

   ```sh
   npm run dev
   ```

- Web app: <http://localhost:5173>
- API liveness: <http://localhost:5000/api/health>
- API + PostgreSQL readiness: <http://localhost:5000/api/ready>

The web development server proxies `/api` requests to the API. Readiness reports `503` until the runtime `DATABASE_URL` is configured and PostgreSQL is reachable.

When SMTP is not configured, local loopback client registration returns a development-only activation link on the confirmation screen so you can complete testing without sending email. This link is never returned in production or to non-local requests; configure SMTP to test real delivery.

## Workspace commands

- `npm run dev` starts the API and web development servers.
- `npm run build` builds contracts, generates Prisma Client, and builds both apps.
- `npm run typecheck` checks the API and web TypeScript projects.
- `npm test` runs API tests.
- `CMP_RUN_AUTH_INTEGRATION_TESTS=true npm run test:integration` runs auth/RBAC and complaint-lifecycle tests against the configured PostgreSQL database and removes their fixtures afterward.
- `npm run db:generate`, `npm run db:validate`, and `npm run db:migrate` manage the Prisma schema and local migrations.
- `npm run db:migrate:deploy` applies checked-in migrations without creating new migrations.
- `npm run db:migrate:status` reports migration state.

## First local administrator

Public registration creates client accounts only and assigns them to the centrally configured Sargodha Enclave organization. To establish its original Super Admin, enter your own values in the private `apps/api/.env` file (never commit them):

```env
SUPER_ADMIN_NAME=
SUPER_ADMIN_USERNAME=
SUPER_ADMIN_EMAIL=
SUPER_ADMIN_INITIAL_PASSWORD=
```

Set a unique username and email and a private 12-72 byte password locally; do not use example credentials or share the values. Restrict the local file with `chmod 600 apps/api/.env`. With `NODE_ENV=development` and database migrations applied, run `CMP_ENABLE_SUPER_ADMIN_BOOTSTRAP=true npm run admin:bootstrap`. The command associates the new account with Sargodha Enclave, bcrypt-hashes the password, and never prints it. It only creates a new account: if an original Super Admin already exists in any organization it makes no changes, and if the configured email or username is already in use it stops without modifying that user. Existing organization details are preserved. Remove the four `SUPER_ADMIN_*` values and disable the opt-in after setup. Sign in at <http://localhost:5173/login> using community slug `sargodha-enclave` and your configured username or email, then confirm the Admin Dashboard loads.

### Production Super Admin bootstrap

The same create-only bootstrap can run against the live database from a trusted operator shell or one-off deployment task. First deploy the checked-in database migrations with the deployment's migration credentials (`npm run db:migrate:deploy`). Confirm the deployment is targeting the intended live database without printing its connection string. Supply `SUPER_ADMIN_NAME`, `SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_EMAIL`, and a strong unique `SUPER_ADMIN_INITIAL_PASSWORD` through the production secret manager; never put the password in a command, source file, or chat. Then run `CMP_ENABLE_SUPER_ADMIN_BOOTSTRAP=true npm run admin:bootstrap` in that environment. The script refuses to run in tests, requires the one-shot opt-in, serializes concurrent bootstrap attempts with a PostgreSQL advisory lock, and exits without changes if an original Super Admin already exists or the identity is taken. Remove the bootstrap secrets and disable the opt-in immediately afterward. Verify sign-in and Admin Dashboard access through the live application. Do not run this against production from a developer machine unless the trusted production operator process explicitly provides that access.

Administrators can update their profile, change their password (which revokes sessions), and request an email change that takes effect only after verification. **Employee Management** is available from Admin Settings; Admins can invite Managers, Workers, and Field Workers, revoke pending invitations, resend them, and change employee roles. Clients and invited employees set their own passwords through the emailed activation link before their accounts are activated. Public registration never accepts an organization or role choice; the server assigns the configured organization and `CLIENT` role after validating the property.

## Monthly billing and invoices

An Admin can open **Billing & Invoices** to configure organization service prices, tax and discount percentages, currency, invoice due dates, the scheduled billing day/time zone, and the billing contact email, phone, and address shown on invoices. Contact details are snapshotted along with the organization name when a draft is generated. Add each billable maintenance service and its price; prices are organization-specific and are never supplied as production defaults. After a maintenance complaint is resolved, an Admin verifies the work and explicitly marks it billable with a service and quantity. Only verified, completed, billable work is eligible for complaint billing. Workers can draft bills for eligible assigned work; Admins and Managers can create, correct, review, and deliver complaint bills according to organization billing settings. Server-side totals use line snapshots, and only Admins/Managers can apply discounts.

Choose a billing period to preview its client totals, then generate monthly draft invoices. Drafts can be regenerated until finalized. Before issuing, an authorized Admin/Manager reviews the client, email, property, line items, and totals in a confirmation dialog. Issuing saves an in-app notification, generates a PDF, and attempts email delivery using the configured SMTP relay. Complaint bills remain approved and non-payable in the client portal if delivery fails; an authorized user can retry delivery. Delivery attempts and failures are recorded. Issued invoice lines and totals are immutable; authorized charges/credits and received payments are recorded separately.

To enable automatic draft generation, configure **Generate monthly invoice drafts automatically**, a billing day (days 29–31 run on the last day of shorter months), and an IANA time zone in billing settings. The API scheduler checks every ten minutes, generates drafts for the previous local calendar month, and records per-organization job attempts for idempotency and retry after failure. Scheduled jobs do not issue or email invoices; an authorized user must confirm issuance. Use `CMP_RUN_AUTH_INTEGRATION_TESTS=true npm run test:integration` for the billing authorization, calculation, duplicate generation, PDF, email failure/retry, and scheduling integration checks. SMTP delivery must be configured for invoice email; failures remain visible in each invoice’s email history.

## Android application build

The existing React/Vite frontend is packaged with Capacitor for Android using application ID `com.communitymaintenance.portal`. The Android project is in [android/](/media/daud/New Volume/Community Maintanance Portal (APP)/android/).

For a standard emulator build, the frontend uses `http://10.0.2.2:5000/api` in native Android builds unless `VITE_API_BASE_URL` is set. Set `VITE_API_BASE_URL` before `mobile:sync` for a physical device or production HTTPS backend:

```bash
VITE_API_BASE_URL=http://192.168.1.50:5000/api npm run mobile:sync
VITE_API_BASE_URL=https://api.example.com/api npm run mobile:sync
```

Do not place database credentials or backend secrets in `VITE_*` variables. They are compiled into the Android assets and are public.

Build the production web assets, copy them into the existing Android project, and generate the debug APK:

```bash
npm run mobile:apk
```

The APK is generated at [app-debug.apk](/media/daud/New Volume/Community Maintanance Portal (APP)/android/app/build/outputs/apk/debug/app-debug.apk).

To test on a physical Android phone against the development API, connect the phone and computer to the same trusted Wi-Fi network, start CMP with `./start-cmp.sh`, and build with the computer's current LAN IP:

```bash
hostname -I
VITE_API_BASE_URL=http://192.168.1.50:5000/api npm run mobile:apk
```

Replace `192.168.1.50` with the computer's LAN IP. Install this newly built APK on the phone; the already-downloaded emulator build targets `10.0.2.2` and cannot reach a computer from a physical phone. Debug builds allow cleartext HTTP for local development, while release builds remain HTTPS-only. Use this only on a trusted network. Verify connectivity by opening `http://<computer-LAN-IP>:5000/api/health` in the phone's browser.

To open Android Studio:

```bash
npm run mobile:android
```

The launcher uses `~/Applications/android-studio/bin/studio.sh` by default. If Android Studio is installed elsewhere, set `CAPACITOR_ANDROID_STUDIO_PATH` to its `studio.sh` path before running the command.

The existing Android configuration uses Java 21, Gradle 8.11.1, Android Gradle Plugin 8.7.2, compile/target SDK 35, and minimum SDK 23. Android Studio or Gradle must use JDK 21. Production release builds must be HTTPS-only. Android debug builds permit cleartext only for the emulator host and local loopback addresses; physical-device LAN testing requires setting the LAN API URL or an HTTPS backend.

## Worker camera and maintenance evidence

The worker task details screen uses the Capacitor Camera plugin in the Android/iOS app. Workers capture optimized JPEG previews in-app, choose **Before maintenance** or **After maintenance**, retake/remove queued images, and upload with retry on network failure. Uploads use the existing private complaint-image storage; PostgreSQL stores the complaint, assignment, uploader, organization, category, file metadata, and content hash. Image files are not served from the web public directory.

An Admin can configure whether before and after photos are required in **Complaint management → Maintenance evidence requirements**. Both are required by default. The API independently checks these settings and a 10-character work summary before allowing a task to resolve. Browser users get an image-picker fallback; native camera capture requires the CMP mobile app.

Build the web assets and sync the native projects with `npm run mobile:sync`. To test on Android, run `npm run mobile:android` to open Android Studio, choose an emulator with a camera (Device Manager → Edit → Camera), and run the app. Also test on a physical Android device: grant/deny camera permission, capture before/after images, disconnect the network during upload, and retry. Device uploads require a reachable HTTPS API; set `VITE_API_BASE_URL` to its `https://.../api` URL before `mobile:sync` and trust the server certificate on the device.

For iOS, use macOS with Xcode: run `npm run mobile:sync`, then `npm run mobile:ios` and run on a simulator or device. `ios/App/App/Info.plist` includes the camera usage description. Test permission denial and enabling camera access in iOS Settings. Native builds cannot be produced on Linux.

The API allows the Capacitor origins `https://localhost` (Android) and `capacitor://localhost` (iOS), and sets secure cross-site session cookies for those native origins. Configure `COMPLAINT_MAX_IMAGE_BYTES` on the API to set the per-image upload cap (default 5 MiB, maximum 20 MiB); keep `COMPLAINT_STORAGE_DIR` outside all public/static directories.

## One-click local Ubuntu launcher

The project includes `start-cmp.sh` and `stop-cmp.sh` for Ubuntu desktop development:

- `start-cmp.sh` loads NVM, validates Node/npm dependencies and ports, starts PostgreSQL only when it is stopped, starts the existing API and Vite workspace scripts, waits for health checks, opens Firefox, and records PID/log state.
- `stop-cmp.sh` stops only the frontend/backend process groups started by this launcher. It preserves PostgreSQL when it was already running and cleans launcher PID files.
- Separate logs are written to `logs/startup.log`, `logs/backend.log`, `logs/frontend.log`, and `logs/error.log`.
- Runtime PID state is stored in `.cmp-runtime/`.

Desktop launchers are installed in `~/.local/share/applications/` and also copied to `~/Desktop/`:

- `Community-Maintenance-Portal.desktop`
- `Stop-Community-Maintenance-Portal.desktop`

If Ubuntu marks a desktop file as untrusted, select **Allow Launching** or run:

```bash
chmod +x ~/Desktop/Community-Maintenance-Portal.desktop
gio set ~/Desktop/Community-Maintenance-Portal.desktop metadata::trusted true
```

The launcher expects PostgreSQL on `localhost:5432`, the API on `http://localhost:5000`, and Vite on `http://localhost:5173`. It reads the existing `apps/api/.env` and `~/.config/cmp/api-secrets.env` without copying or exposing credentials.

## Local demo accounts

To create isolated non-Admin accounts for local testing, set `CMP_ENABLE_DEMO_USERS=true` and choose `DEMO_INITIAL_PASSWORD` in the private development environment file, then run `npm run demo:seed-users` once. The seed creates a separate `cmp-demo` organization with three clients, two managers, five workers, and two field workers. It never creates an Admin account or prints a password; the supplied password is bcrypt-hashed and shared by the local demo accounts. The command refuses production and refuses to overwrite an existing `cmp-demo` organization. Remove `DEMO_INITIAL_PASSWORD` after seeding.

Field workers can submit a violation report from **Report a violation** using an active client/property association, a configurable organization category, incident location/time, description, and at least one private evidence image. They can review only reports they submitted. Administrators can add, edit, activate, and deactivate violation categories in **Violations → Violation categories**; changes are organization-scoped and existing reports retain their category-name snapshot.

Field Workers can also capture violation evidence directly with the official Capacitor Camera plugin. The report screen uses the native rear camera in the Android/iOS app, checks camera permissions, shows denied-permission settings guidance, supports capture, capture-again, retake, remove, preview, optimization, and retryable submission. Desktop browsers use an image-picker/capture fallback. Violation report photos use the existing authenticated private-image storage and remain organization-scoped and private.

Violation warnings are stored as separate, time-bounded records rather than status text alone. Authorized administrators and managers can issue a formal warning; the affected client can view and acknowledge it. Fine proposals are organization-scoped and begin in `PENDING_APPROVAL`; Managers may propose fines, while only Administrators may approve or reject them. Approved fine amounts and rejection reasons are preserved for audit/history.

An approved violation fine can be converted into exactly one organization-scoped fine invoice. The invoice uses the existing invoice PDF, email delivery, resend, status, payment, and client-access infrastructure. Fine invoices include the violation reason and affected property without maintenance invoice line-items. The fine invoice is prevented from duplicate generation and is visible only to the affected client and authorized staff. Fine payment processing remains separate from invoice issuance.

Affected clients can submit one active appeal against an open violation notice. Appeals include the submitted reason, status, decision history, and administrator review note. Administrators and Managers can mark an appeal under review, accept it, or reject it; submitted and reviewed appeals are visible only to authorized organization staff and the submitting client.

Violation fine invoices use the existing payment ledger. Authorized staff can record partial or full payments with a payment method, optional bank/reference information, receipt number, and received date. Receipt numbers are organization-unique, overpayments and duplicate receipts are rejected, and payment status changes to partially paid, paid, or overdue according to the outstanding balance and due date.

The Reports workspace includes organization-wide violation analytics with optional date filtering. Administrators and Managers can review violation totals, overdue notices, warnings, active appeals, fine proposals and approvals, collected fines, outstanding fine balances, category/property distributions, monthly trends, and status totals. Reports can be exported as CSV from the browser or native app interface.

## Current scope

The project now includes the PostgreSQL/Prisma schema and migrations for organizations, users, roles, properties, complaints, assignments, violations, notifications, tokens, and audit history. Tenant tables use forced row-level security, and the API provides a transaction helper for trusted organization-scoped operations. See [docs/database.md](./docs/database.md) for the model and operational security requirements.

Authentication and role-based access are integrated across complaint workflows, administrator search/assignment/verification, staff task updates, Field Worker violation reporting, warning acknowledgment, fine approval/invoicing/payment, client appeals, and organization reports. Complaint and violation images are stored outside the web public directory and served only through authenticated, ownership-checked routes. All Violation records, warnings, fines, appeals, evidence, payment metadata, and history are organization-scoped and audited through tenant-scoped transactions.

## Violation system completion checklist

- Phase 1: configurable categories and Field Worker reports.
- Phase 2: native Capacitor camera evidence capture and private uploads.
- Phase 3: formal warnings, fine proposals, fine approval/rejection, and client acknowledgment.
- Phase 4: approved-fine invoice generation, duplicate prevention, PDF, email, and client access.
- Phase 5: client appeals and administrative appeal review.
- Phase 6: partial/full fine payments, payment methods, receipt numbers, and balance validation.
- Phase 7: organization reports and CSV exports.
- Phase 8: production hardening, full test/build verification, migration verification, and native asset synchronization.

For production, set `COMPLAINT_STORAGE_DIR` to a private persistent directory outside all static web roots; the default `apps/api/uploads` is for local development only. See [docs/database.md](./docs/database.md) for image access and complaint workflow rules.

Actual `.env` files are ignored by Git. Never commit credentials or secrets.
