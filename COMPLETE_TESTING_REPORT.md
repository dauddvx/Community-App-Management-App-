# Complete Application Testing Report

**Updated:** 2026-12-31
**Final status:** BLOCKED — local API is not listening on its configured port; the browser smoke test and real SMTP delivery remain for the user.

This report distinguishes executed checks from static inspection. A passing build or mocked integration test is not evidence of production email delivery or live production health.

## 1. Environment Status

- **Local frontend:** `http://localhost:5173/` returned HTTP 200 to a command-line probe. No browser interaction was performed; the user will test the shared browser page.
- **Backend on expected port 5000:** Not listening during this investigation. Direct health/readiness requests could not connect; Vite's `/api/health` proxy returned HTTP 500. The latest backend log entry is a graceful `SIGTERM` shutdown at `2026-12-31T14:20:35Z`; no later startup or registration-500 event appears.
- **Temporary startup check:** Started the API briefly on diagnostic port 5501; `/api/health` and `/api/ready` returned HTTP 200, with database reported connected. That check made GET requests only, and the temporary server was stopped afterward.
- **Local database:** Runtime config resolves to loopback PostgreSQL database `cmp_dev` (not a production host). Read-only checks in the app's tenant RLS context found the default tenant, all five expected roles including `CLIENT`, and three active properties: `LOCAL-RES-001`, `LOCAL-COM-001`, `LOCAL-MIX-001`. No migrations, manual data changes, or production record changes were made; the auth integration suite used generated fixtures and cleanup.
- **SMTP configuration:** The API environment schema loads successfully and the existing Nodemailer service reports configured. No environment values were displayed or modified.
- **Production frontend/backend/database:** Not tested. No confirmed production URLs or production access were available from the inspected configuration. No production changes were made.
- **Runtime:** Local Node.js 26.15.1 and npm 11.21.3; project requirements are Node.js 20.19+ and npm 10+.

## 2. API Testing Summary

- **Static route registrations:** 120 (118 business route handlers plus 2 health routes); 120 unique method/path pairs.
- **Earlier full API integration run:** 18 passed across authentication, billing, complaint, and management suites against a dedicated loopback scratch database.
- **Current authentication/registration integration run:** 9 passed against verified local `cmp_dev`; it verified successful registration and that retrying an already-active email returns the generic 202 response without sending another email or creating a second account. The email service was mocked and the suite cleaned up its generated fixtures.
- **Current API unit/foundation run:** 13 passed; 18 database-backed cases were skipped in that separate run because integration execution was disabled.
- **Current API typecheck/build:** Both passed.
- **Per-endpoint execution:** Not complete. The suite covers major workflows, access boundaries, uploads, billing, and error cases, but does not individually test every endpoint.
- **Per-endpoint request/response/database-effect matrix:** Pending. The list below is a static method/path inventory; each route's body schema, full response shape, and exact database effects still need endpoint-by-endpoint mapping.
- **General middleware:** Business routers use authentication, permission checks, and role checks, with resource/tenant checks in their handlers and services. Authentication routes have endpoint-specific public/session policies; health routes are public.

### Static method/path inventory

| Module | Count | Method and path |
|---|---:|---|
| Health | 2 | `GET /api/health`; `GET /api/ready` |
| Access control | 7 | `GET /api/admin/access-control`; `GET /api/admin/access-control/history`; `PATCH /api/admin/access-control/roles/:roleCode/permissions`; `POST /api/admin/access-control/roles/:roleCode/restore-defaults`; `GET /api/admin/access-control/employees/:employeeId/permissions`; `PUT /api/admin/access-control/employees/:employeeId/permissions`; `DELETE /api/admin/access-control/employees/:employeeId/permissions/:permissionId` |
| Admin | 13 | `GET /api/admin/dashboard`; `GET /api/admin/complaints`; `GET /api/admin/complaint-categories`; `GET /api/admin/maintenance-staff`; `GET /api/admin/maintenance-evidence-policy`; `PATCH /api/admin/maintenance-evidence-policy`; `GET /api/admin/complaints/:complaintId`; `POST /api/admin/complaints/:complaintId/assign`; `PATCH /api/admin/complaints/:complaintId/priority`; `PATCH /api/admin/complaints/:complaintId/status`; `POST /api/admin/complaints/:complaintId/remarks`; `PATCH /api/admin/users/:userId/status`; `POST /api/admin/complaints/:complaintId/verify` |
| Admin management | 25 | `GET /api/admin/clients`; `GET /api/admin/employees`; `POST /api/admin/employees`; `GET /api/admin/employees/:employeeId`; `PATCH /api/admin/employees/:employeeId`; `PATCH /api/admin/employees/:employeeId/role`; `PATCH /api/admin/employees/:employeeId/status`; `DELETE /api/admin/employees/:employeeId/sessions`; `POST /api/admin/employees/:employeeId/activation`; `DELETE /api/admin/employees/:employeeId/activation`; `GET /api/admin/violations/options`; `GET /api/admin/violation-categories`; `POST /api/admin/violation-categories`; `PATCH /api/admin/violation-categories/:categoryId`; `GET /api/admin/violations`; `GET /api/admin/violation-reports`; `POST /api/admin/violations`; `POST /api/admin/violations/:violationId/warnings`; `POST /api/admin/violations/:violationId/fines`; `PATCH /api/admin/violations/:violationId/appeals/:appealId`; `PATCH /api/admin/violations/:violationId/fines/:fineId`; `POST /api/admin/violations/:violationId/fines/:fineId/invoice`; `GET /api/admin/violations/:violationId`; `PATCH /api/admin/violations/:violationId/status`; `POST /api/admin/violations/:violationId/remarks` |
| Authentication | 14 | `GET /api/auth/config`; `POST /api/auth/register`; `PATCH /api/auth/me/profile`; `POST /api/auth/me/password`; `POST /api/auth/me/email`; `POST /api/auth/email/verify`; `POST /api/auth/login`; `POST /api/auth/refresh`; `POST /api/auth/logout`; `POST /api/auth/activation/resend`; `POST /api/auth/activate`; `POST /api/auth/password/forgot`; `POST /api/auth/password/reset`; `GET /api/auth/me` |
| Admin billing | 18 | `GET /api/admin/billing/services`; `GET /api/admin/billing/properties`; `GET /api/admin/billing/summary`; `POST /api/admin/billing/services`; `PATCH /api/admin/billing/services/:serviceId`; `GET /api/admin/billing/settings`; `PATCH /api/admin/billing/settings`; `GET /api/admin/billing/completed-work`; `PATCH /api/admin/billing/completed-work/:complaintId`; `GET /api/admin/billing/invoices`; `POST /api/admin/billing/invoices/preview`; `POST /api/admin/billing/invoices/generate`; `GET /api/admin/billing/invoices/:invoiceId/pdf`; `GET /api/admin/billing/invoices/:invoiceId`; `POST /api/admin/billing/invoices/:invoiceId/issue`; `POST /api/admin/billing/invoices/:invoiceId/email/resend`; `POST /api/admin/billing/invoices/:invoiceId/adjustments`; `POST /api/admin/billing/invoices/:invoiceId/payments` |
| Billing workflow | 13 | `GET /api/billing/permissions`; `GET /api/billing/complaints`; `GET /api/billing/services`; `GET /api/billing/bills`; `POST /api/billing/bills`; `GET /api/billing/bills/:invoiceId`; `PATCH /api/billing/bills/:invoiceId`; `POST /api/billing/bills/:invoiceId/submit`; `POST /api/billing/bills/:invoiceId/review`; `POST /api/billing/bills/:invoiceId/send`; `POST /api/billing/bills/:invoiceId/email/resend`; `POST /api/billing/bills/:invoiceId/attachments`; `GET /api/billing/bills/:invoiceId/attachments/:attachmentId` |
| Client | 11 | `GET /api/client/properties`; `GET /api/client/complaint-categories`; `GET /api/client/complaints`; `POST /api/client/complaints`; `GET /api/client/complaints/:complaintId`; `GET /api/client/notifications`; `GET /api/client/violations`; `GET /api/client/violations/:violationId`; `POST /api/client/violations/:violationId/respond`; `POST /api/client/violations/:violationId/warnings/:warningId/acknowledge`; `POST /api/client/violations/:violationId/appeals` |
| Client billing | 4 | `GET /api/client/invoices`; `GET /api/client/billing-summary`; `GET /api/client/invoices/:invoiceId`; `GET /api/client/invoices/:invoiceId/pdf` |
| Complaint evidence | 1 | `GET /api/complaints/:complaintId/attachments/:attachmentId` |
| Staff | 11 | `GET /api/staff/notifications`; `GET /api/staff/tasks`; `GET /api/staff/tasks/:complaintId`; `GET /api/staff/tasks/:complaintId/history`; `POST /api/staff/tasks/:assignmentId/remarks`; `PATCH /api/staff/tasks/:assignmentId/status`; `POST /api/staff/tasks/:assignmentId/attachments`; `GET /api/staff/violations/options`; `GET /api/staff/violations`; `GET /api/staff/violations/:violationId`; `POST /api/staff/violations` |
| Violation evidence | 1 | `GET /api/violations/:violationId/attachments/:attachmentId` |

Request schemas are primarily in [apps/api/src/validators/](./apps/api/src/validators/); route handlers and response shapes are in [apps/api/src/routes/](./apps/api/src/routes/).

## 3. Email Testing

- **Provider:** Nodemailer SMTP transport, determined from code. The secure connection mode is inferred from port 465 versus other ports; SMTP authentication is optional but username and password must be configured together.
- **Local SMTP configuration:** Present and accepted by the application's configuration schema; `isEmailConfigured()` returned `true`. Values were suppressed.
- **Transport connectivity/authentication/delivery/inbox:** The user reports that Nodemailer `transporter.verify()` succeeded; I did not repeat external SMTP authentication or send a message. I did run the real service against a loopback-only SMTP endpoint on port 1; it mapped the controlled connection failure to `EMAIL_DELIVERY_FAILED`/HTTP 503 without contacting an external host.
- **Mocked email flows:** The current registration integration test passed with the email module mocked. Earlier billing integration tests also passed with mocked delivery/failure/retry behavior. These are not real SMTP or inbox-delivery evidence.
- **Templates/triggers:** Code inspection found authentication activation, invitation, password reset, email-change verification, invoice issue/resend call sites. Actual provider acceptance and recipient delivery remain unverified.
- **Production email:** Not tested; production configuration and provider logs were unavailable.
- **Failure behavior:** `sendActionEmail()` converts transport exceptions to `EMAIL_DELIVERY_FAILED` (HTTP 503). Registration commits the invited account and activation token before attempting email; on send failure those records remain, and another registration attempt for that still-invited address rotates the token and retries. This path was inspected, not triggered against the real provider.
- **Remaining:** Real provider acceptance, delivery, and inbox placement are not established by this investigation. Do not copy secret values into the sample file or chat.

## 4. Authentication Testing

- **Executed:** The current 9-test auth integration suite passed, including client registration, activation, sessions, role/tenant boundaries, and employee flows. Email calls were mocked. Earlier full integration suites also passed.
- **Duplicate email:** The auth integration test verified the active-account duplicate case. The invited-account path was inspected: it issues a fresh activation token and retries delivery.
- **Pending:** Complete endpoint-by-endpoint negative cases and a dedicated real-account Super Admin session verification.
- **Limits:** No production accounts or live external mail actions were used.

## 5. Database Testing

- **Connection/readiness:** Database connection was verified read-only from the API configuration and `/api/ready` returned HTTP 200 on the temporary diagnostic instance. The expected API port 5000 is currently unavailable.
- **Schema/migrations:** Prisma validation passed; local database is current at 29 migrations.
- **Workflows:** Integration suites exercised complaint, billing, access-control, violation, notification, and payment persistence paths using fixtures.
- **Production data:** Not accessed or modified.

## 6. File Upload Testing

- **Executed:** Integration suites exercised authenticated complaint/task evidence and billing attachment upload/retrieval paths using test fixtures.
- **Pending:** Production persistence, deployed storage permissions, and mobile camera/device workflows were not verified.

## 7. Business Workflow Testing

- **Complaint lifecycle:** Client submission through assignment, staff work/evidence, resolution, verification, closure/reopen and privacy boundaries: covered by passing integration suite.
- **Complaint billing/invoices:** Drafting, review, totals, attachments, delivery state transitions, and resend behavior with mocked email: covered by passing integration suite.
- **Violations:** Reporting/evidence, notices, warning acknowledgement, appeals, role and ownership boundaries: covered by passing integration suite.
- **Scheduled billing:** Idempotent preview/generation/scheduler behavior covered by integration suite; no production scheduler was invoked.

## 8. Security Findings

- **Fixed:** Client self-service violation actions were missing the required default `VIOLATIONS:CREATE` grant.
- **Fixed:** Worker complaint-bill drafting was blocked by the missing `BILLING:CREATE` grant despite the service allowing eligible Worker drafts.
- **Fixed:** Manager bill creation/edit, verification, and delivery grants did not match the existing billing workflow settings and tested capabilities.
- **Fixed in tests:** Access-control test used an override record ID where the API expects a permission ID; an unauthorized Worker attachment request expects 403 at permission middleware, not 404.
- **Credential hygiene:** The checked-in sample environment file contained non-placeholder bootstrap identity/password material. It has been replaced with blank operator-configured fields. If any prior values are active, rotate/revoke them through the secret manager.
- **Security scope remaining:** The complete static vulnerability/performance audit and production configuration review were not completed. Existing security integration coverage is not a substitute for that review.

## 9. Bugs Identified and Fixed

1. **Client violation actions denied** — role provisioning omitted `VIOLATIONS:CREATE`; added the default and an additive migration.
2. **Worker complaint-bill drafts denied** — role provisioning omitted `BILLING:CREATE`; added the default and an additive migration. Existing discount authorization remains enforced by the service.
3. **Manager complaint-billing workflow denied** — defaults lacked billing create/edit, verification approval, and delivery grants despite the workflow settings. Added matching defaults and an additive migration.
4. **Integration fixture mismatch/unsafe singleton mutation** — fixtures now grant only their isolated test Admin the permissions needed for the scenarios; the test no longer promotes/deletes a protected global Super Admin.
5. **Access-control restore assertion** — test now sends the permission ID expected by the endpoint, not the override record ID.
6. **Sample configuration secret material** — replaced non-placeholder bootstrap values with blank fields.

The three additive permission migrations were applied to the local `cmp_dev` database. Apply them to production only through the normal reviewed deployment process; no production migration was run.

**Deployment review required:** The migrations update existing role grants as well as future role provisioning. If an organization intentionally customized these specific grants to deny the listed actions, review those customizations before deploying because the migration may re-enable them.

## 10. Remaining Issues

- Restart the API on port 5000 (`cd apps/api && npm run dev`). The current generic 500 is reproducible at the Vite proxy because its API upstream is stopped; it is not evidence of an SMTP or registration-service exception.
- No matching registration HTTP 500/request ID exists in `logs/backend.log`; previous registration entries there are 400 or 503. If registration still fails after the API is listening, capture the returned request ID and its corresponding backend log entry.
- Actual SMTP delivery has not been tested by me. The user reports SMTP authentication verification succeeded; the user should perform the controlled recipient/inbox test.
- User to perform browser/UI validation in the shared browser page; no browser interactions were performed.
- Production URLs/access and deployment health were unavailable; production status remains unknown.
- Full per-endpoint payload/response/database-effect/error matrix and every-endpoint test pass remain outstanding.
- Production upload durability, mobile device/camera behavior, provider delivery logs, and complete security/performance review remain outstanding.
- No production application code or `.env` was modified during this investigation. The auth integration test was extended with the duplicate-email assertion; no migrations or manual record deletions were involved.
- The authentication integration run emitted a non-fatal PostgreSQL client concurrency deprecation warning.

## 11. Final Status

**BLOCKED** — the current reproduced 500 is caused by the API process not listening on port 5000. The API starts and reports ready on a temporary port, and auth/registration integration tests pass with mocked email. Restart the normal API process; if the actual registration request still fails, its request ID and fresh backend logs are needed to identify any separate route-level error. Real SMTP delivery, browser validation, production verification, and complete per-endpoint/security coverage remain outstanding.

## 12. Files Inspected and Modified

- **Inspected:** Registration page/API client and error notice; Vite proxy; auth route, validator, service, email service, environment/Prisma/origin config; API server and scheduler; error/request logging middleware; auth integration tests; Prisma property/role schema; local backend log.
- **Modified:** [apps/api/src/auth.integration.test.ts](./apps/api/src/auth.integration.test.ts) — asserts duplicate active registration does not send another email or create another account. [COMPLETE_TESTING_REPORT.md](./COMPLETE_TESTING_REPORT.md) — this updated report.
- **Not modified:** Production application code and `apps/api/.env`.
