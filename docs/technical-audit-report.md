# Community Maintenance Portal technical audit

## Assessment

The audit found and fixed reliability and privacy issues in request handling, cached user data, private image storage, shutdown behavior, toast timers, and frontend request deadlines. API authorization/workflow integration tests and production builds pass. This is **not a production-readiness certification**: database backup/restore and browser-driven, authenticated end-to-end workflows remain unverified.

## Findings and fixes

| Area | Finding | Action |
| --- | --- | --- |
| API errors | Malformed JSON and oversized JSON bodies could be reported as internal errors. | Request IDs/logging now precede body parsing; parser failures return structured 400/413 responses without exposing internals. Regression tests cover both cases. |
| Browser session privacy | Protected React Query data could survive logout, expiration, or account switching. | Clear non-auth query data at session boundaries while retaining the auth query needed for routing. |
| Private image storage | The public-directory guard depended on the process working directory. | Resolve the web public directory relative to the storage module and test public/private path decisions. |
| Request/server lifecycle | Requests and shutdown draining could remain open indefinitely; fatal process errors lacked a bounded shutdown path. | Add client/server timeouts, bounded graceful shutdown, and fatal-error logging/shutdown. |
| Frontend request deadline | The browser timeout ended after response headers, leaving response-body reads without a deadline. | Keep the timeout active through JSON body consumption, including error payloads. |
| Toast lifecycle | Dismissed toast timers could remain scheduled. | Track and clear active timers on dismissal and unmount. |
| Frontend load | Authenticated layout, login, and shared page helpers coupled unrelated lazy-loaded feature chunks. | Extract those modules and route-load them independently. |
| Integration test stability | Parallel database fixtures contended and timed out. | Run database integration files serially with an explicit 30-second test timeout. The final serial run passes. |
| Concurrent task state | Duplicate concurrent status updates needed regression coverage. | Add an integration case for concurrent status updates and pagination assertions. |

No unrelated business features were added.

## Security review

- The PostgreSQL-backed integration suite passed anonymous, wrong-role, cross-tenant, property/task ownership, refresh-token replay, logout, suspension, complaint lifecycle, internal-remark privacy, notification, and private-image scenarios.
- Reviewed protected API access is tenant-scoped and role-gated; the documented database design uses transaction-local organization context and row-level security. The integration suite passed its cross-tenant denial cases.
- Complaint image upload checks size, allowed MIME type and file signature, stores generated paths outside the public directory, and serves images through authenticated routes.
- Reviewed SQL access uses Prisma parameterized/tagged operations; no unsafe raw SQL interpolation was identified. No `dangerouslySetInnerHTML` usage was found in the reviewed frontend.
- `npm audit` reported **0 known dependency vulnerabilities**.
- These checks are bounded to the inspected code and automated scenarios; they are not a penetration test or a guarantee against unknown vulnerabilities.

## Verification results

| Check | Result |
| --- | --- |
| Prisma schema validation and migration status | Passed; seven migrations were reported up to date. |
| Workspace typecheck | Passed for contracts, API, and web. |
| Standard test command | Passed: 7 tests; 10 opt-in PostgreSQL integration tests skipped by default. |
| PostgreSQL integration command | Passed: 10/10 tests across authentication, complaint, and management workflows. |
| Production build | Passed for contracts, API, and web. |
| Dependency audit | Passed: 0 vulnerabilities. |
| API health | `GET /api/health` returned HTTP 200. |
| Browser smoke | Login rendered; unauthenticated `/employees` redirected to `/login`; no horizontal overflow at 390px or 1440px; no page-level JavaScript exceptions. Authentication probe requests returned expected 401 responses while signed out. |

The latest build's main JavaScript entry was **318.96 kB (99.92 kB gzip)**, with authentication, complaint, workspace, employee, and violation route modules split into lazy chunks. The earlier baseline recorded during this audit was approximately 453 kB (131 kB gzip) for the main entry.

The successful PostgreSQL integration run still emits a `pg@9` deprecation warning about overlapping `client.query()` calls. It did not fail the suite but should be resolved before upgrading to pg 9.

## Remaining risks and required follow-up

1. **Backup and restore are unverified.** Exercise a documented backup and restore against a non-production PostgreSQL instance before production launch.
2. **Frontend test coverage is missing.** The web workspace has no component-test suite; authenticated cross-role browser workflows and the complete admin/client/staff A–K scenario were not run end-to-end. Add automated browser coverage for login/registration, complaint assignment and resolution, evidence upload, verification/closure, and violation notices.
3. **Rate limiting is process-local.** Multi-instance production deployments need a shared rate-limit store and explicitly configured trusted-proxy behavior; do not trust arbitrary forwarded IP headers.
4. **Operations need deployment-specific verification.** Configure independent production JWT secrets, SMTP delivery, durable private attachment storage, restricted storage permissions, backups, and monitoring. Registration and recovery deliberately return service errors when SMTP is not configured.
5. **Performance capacity is unmeasured.** Pagination and lazy loading are present, but no production-like load test or database query profiling was run.
6. **The response-body timeout fix has no dedicated frontend unit test.** Typecheck/build and browser smoke passed; it should receive a focused test when a web test harness is introduced.

## Readiness decision

Reliability improvements and API workflow/access checks are complete for the scope tested, but the application must **not** be described as production-ready yet. Close the backup/restore gap, add and pass authenticated frontend end-to-end coverage, and verify deployment-specific rate limiting, SMTP, storage durability, and observability before making that claim.
