# Complete Application Testing Report

**Run date:** 2026-12-31  
**Final status:** BLOCKED

This report distinguishes executed checks from static inspection. A passing build or mocked integration test is not evidence of production email delivery or live production health.

## 1. Environment Status

- **Local frontend:** `http://localhost:5173/` returned HTTP 200 to a command-line probe. No browser interaction was performed; the user will test the shared browser page.
- **Local backend:** `/api/health` returned HTTP 200; `/api/ready` returned HTTP 200 and reported ready.
- **Local database:** PostgreSQL on loopback, database `cmp_dev`. Prisma schema validation passed; all 29 checked-in migrations are applied.
- **Production frontend/backend/database:** Not tested. No confirmed production URLs or production access were available from the inspected configuration. No production changes were made.
- **Runtime:** Local Node.js 26.15.1 and npm 11.21.3; project requirements are Node.js 20.19+ and npm 10+.

## 2. API Testing Summary

- **Static route registrations:** 120 (118 business route handlers plus 2 health routes); 120 unique method/path pairs.
- **Automated API integration tests:** 18 passed across authentication, billing, complaint, and management suites, against a dedicated loopback test database with checked-in migrations.
- **API unit/foundation tests:** 13 passed. The 18 database-backed integration cases were skipped in this separate run because the suite was explicitly disabled.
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
- **Local SMTP configuration:** Not configured in the inspected local environment. The SMTP host, port, sender, and optional auth fields are absent there. This is the direct configuration blocker for real local delivery.
- **Transport connectivity/authentication/delivery/inbox:** Not tested, as requested. No email was sent and no SMTP connection was made.
- **Mocked email flows:** Billing integration tests passed with a mocked email service, including failed-delivery/retry behavior. This is not SMTP or inbox-delivery evidence.
- **Templates/triggers:** Code inspection found authentication activation, invitation, password reset, email-change verification, invoice issue/resend call sites. Actual provider acceptance and recipient delivery remain unverified.
- **Production email:** Not tested; production configuration and provider logs were unavailable.
- **Required operator action:** Configure `SMTP_HOST`, `SMTP_PORT`, and a verified `SMTP_FROM` in the local private environment; add `SMTP_USER` and `SMTP_PASSWORD` together only if the relay requires credentials. Do not copy secret values into the sample file or chat.

## 4. Authentication Testing

- **Executed:** Login/session, role/permission denial, tenant and ownership boundaries, client registration, token reset/rotation, suspension behavior, and account/employee flows are covered by the passing API integration suites.
- **Pending:** Complete endpoint-by-endpoint negative cases and a dedicated real-account Super Admin session verification.
- **Limits:** No production accounts or live external mail actions were used.

## 5. Database Testing

- **Connection/readiness:** Local API readiness returned HTTP 200.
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

- Configure real SMTP credentials/sender securely; actual delivery has not been tested and is intentionally left for the user.
- User to perform browser/UI validation in the shared browser page; no browser interactions were performed.
- Production URLs/access and deployment health were unavailable; production status remains unknown.
- Full per-endpoint payload/response/database-effect/error matrix and every-endpoint test pass remain outstanding.
- Production upload durability, mobile device/camera behavior, provider delivery logs, and complete security/performance review remain outstanding.
- Build completed with non-blocking Rollup warnings about third-party Zod annotations and a Node PostgreSQL-driver deprecation warning during integration tests; neither caused a test/build failure.

## 11. Final Status

**BLOCKED** — local schema/build/API tests passed, but SMTP configuration and delivery evidence, production verification, user-owned browser testing, and complete per-endpoint/security coverage remain outstanding.
