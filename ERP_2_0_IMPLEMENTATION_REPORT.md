# The Cam Crew ERP 2.0 implementation report

**Release verdict — NOT READY.** This increment adds administration, search and workshop functionality to the existing app. The full ERP scope remains open, and authenticated Firebase and Cloudinary workflows need staging verification.

## Phase status

| Phase | Delivered in this increment | Remaining |
| --- | --- | --- |
| 01. Core Admin | Two canonical roles, legacy session compatibility, deny-by-default permission normalization, Admin session revocation, last login, audit paging, grouped navigation, and search across four modules. Removed a hardcoded payment figure. | Separate financial and operational permissions, full dashboard statistics and attention panel, complete search coverage, and broader responsive and accessibility QA. |
| 02. Sales and Billing | Kept existing invoice, product and customer flows. Added local coverage for decimal billing, leading-zero HSN/SAC snapshots, and historical tax calculations. | Quotations, conversion, invoice drafting and cancellation lifecycle, partial payments, advance receipts, allocations and reversals. End-to-end PDF and print verification remains open. |
| 03. Inventory and Purchases | Kept transactional invoice stock allocation and existing catalogue units. | Purchases, suppliers, stock movement ledger, explicit unit conversions, serials, low-stock workflows and concurrency verification. |
| 04. Service Operations | Added a paginated Workshop custody list that opens the existing Service Request drawer for authorized actions. | Workshop aggregates and filters, equipment receipts, independent technician records, work calendar, projects, service completion documents and service-to-invoice conversion. |
| 05. Finance and Maintenance | Report CSV escapes spreadsheet formulas. The export button requires a new explicit permission for Admins who can open Reports. | Server-authorized export endpoints, other export formats, payment and expense ledgers, profit reports, warranty, AMC, expanded notifications and cross-module WhatsApp sharing. |
| 06. Security, Performance and QA | Added local regression coverage and staging instructions. | Authenticated API integration coverage, emulator and browser checks, server export authorization, purchase-cost and confidential-field isolation, CSRF review, attachment coverage and production performance testing. |

## Existing paths retained

- The public homepage, branding and public Service Request submission paths were outside this increment's edits. The public rate-limit and duplicate-submission code remains in place.
- The service workspace retains table, Kanban and card views, assignment, history, photos, notes and the existing Return Date column. Workshop links to the same custody workflow as the service list.
- Service closure and deletion use existing equipment protections. The existing server deadline, recovery job, request-owned subcollection cleanup and Cloudinary invalidation path remain in the source. These paths need integration testing.
- Existing invoice numbering, non-GST invoice calculations, product HSN/SAC snapshots, legacy taxed invoice rendering and measured-quantity stock allocation remain in their existing implementations.
- Existing sidebar collapse and persistence are reused. Global search is debounced and server-side, with case-sensitive prefix matching on selected fields and up to eight returned matches per authorized module. The underlying billing state endpoint still loads entire collections. The Service Requests page discloses that its local search, filters and totals cover only the first four fetched batches of 50 records when more results exist. Older requests can be found using workspace prefix search. Notifications examine the most recent 200 documents.

## Identity and data

- Runtime roles are `superadmin` and `admin`. Signed legacy identities `super_admin` and `sub_admin` are normalized after signature verification. The primary account still uses the existing configured credentials and fixed identity. Admin records cannot grant themselves elevated access.
- The legacy `camCrewSubAdmins` collection and `/api/admin/sub-admins` routes keep their names and document IDs. Explicit permissions are preserved. Missing or invalid permissions now produce an empty grant set. Workshop requires explicit Workshop and Service view grants for restricted accounts. Before rollout, identify accounts relying on implicit permission templates and have the Super Admin explicitly review and save the intended permissions. No automatic backfill is required.
- Account records gain optional `lastLoginAt`, written using a server timestamp after a successful restricted-account login. Session revocation, status changes and password resets atomically increment the existing `sessionVersion`. A revocation takes effect on subsequent server-side authorization checks. Password reset still uses the existing server-side hash.
- Existing collections include `camCrewInvoices`, `camCrewCustomers`, `camCrewProducts`, `camCrewConfig`, `camCrewSubAdmins`, `camCrewAdminActivityLogs`, `camCrewAdminLoginRateLimits`, `billingClientRequests`, and `billingClientRequestAssetJobs`. Workshop queries the existing `collectedEquipment` subcollections and batch-reads projected parent headers. It skips hidden or missing parent requests. No collection is added.
- Search uses single-field ordering. Audit pagination uses `createdAt` and a document snapshot cursor. Workshop uses collection-group document ID ordering. Verify these queries with staging index settings and capture any missing index requirements before deploying. The repository has no checked-in index or rules configuration to validate against the deployed project.
- Confirm Firestore client rules prevent direct public or browser access to protected business records and their subcollections. The server routes use Firebase Admin and enforce their own checks independently of Firestore client rules.
- Report CSV is generated from data already available in Reports. Its new permission controls the interface. Server-side export and field-level financial controls remain a release requirement.

## Files changed in this increment

| Files | Purpose |
| --- | --- |
| `lib/adminRoles.js`, `lib/adminSession.js`, `lib/adminPermissions.js`, `lib/billingServerAuth.js`, `lib/adminAudit.js` | Canonical roles, compatibility, permission checks and audit identity. |
| `app/api/admin/login/route.js`, `app/api/admin/sub-admins/route.js`, account and password subroutes, `app/api/admin/activity-logs/route.js`, `app/api/billing/import/route.js` | Role authorization, login metadata, atomic session invalidation and audit pages. |
| `app/api/admin/search/route.js`, `components/AdminSearch.jsx` | Bounded, permission-filtered search and keyboard-accessible result buttons. |
| `app/api/admin/workshop/route.js`, `components/Workshop.jsx`, `components/ServiceRequests.jsx` | Custody listing and integration with the existing service detail drawer. |
| `app/admin/dashboard/DashboardClient.jsx`, `components/Shell.jsx`, `components/SubAdminManagement.jsx` | Navigation, search handoff, Admin account actions and activity paging. |
| `components/Pages.jsx`, `components/Widgets.jsx`, `lib/csv.js` | Dashboard payment display and report export controls. |
| `package.json`, `tests/erp-core.test.mjs`, this report | Local regression checks and release notes. |

No source files were removed. The working tree already contained tracked edits and untracked implementation files when this increment started. Review and stage intended files individually.

## Local verification

- Node.js 24.18.1, Next.js 15.5.29, React and React DOM 19.3.1, Firebase 13.3.0, Firebase Admin 14.5.1, Cloudinary 2.11.0, and pdf-lib 1.17.1 were inspected from installed dependencies.
- Seven local Node tests passed for signed sessions, legacy roles, invalid or expired sessions, missing permissions and write-only isolation, measured billing, historic tax calculations, HSN/SAC snapshots, Kolkata custody date labels, and CSV escaping. The tests use no external service.
- The project has no standalone lint or typecheck script. Next.js ran its build-time lint and type-validity phase. The repository uses JavaScript.
- The regular workspace build encountered missing Next.js output files during a build with the existing development server active. Final verification uses a separate filesystem copy and independent build output.
- The isolated production build succeeded. Local HTTP smoke checks returned 200 for the homepage and public request form, 307 for the logged-out dashboard, and 401 for session, search, workshop, activity and cleanup endpoints without authorization. The dashboard's reported first-load JavaScript was 283 kB. This is a build size, with no measured response-time benchmark.
- The diff check identified pre-existing trailing whitespace in `jsconfig.json`. The diff check passed with that file excluded. Local environment and service account files are Git-ignored. No credential values are included here.
- No authenticated browser test, Firestore emulator or live-service test, PDF rendering verification, production timing measurement, or production data mutation was performed.

## Staging and production prerequisites

| Area | Configuration names and checks |
| --- | --- |
| Admin | `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`. Test session signing, login throttling, primary account access and invalidation for a restricted account in staging. |
| Firebase Admin | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, or `GOOGLE_APPLICATION_CREDENTIALS` where supported. Confirm the exact staging project and verify rules, indexes, read limits and least-privilege IAM. |
| Firebase client | `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID`. Match the intended Firebase environment. |
| Cloudinary | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. Verify staging upload validation, protected delivery, failed upload recovery, asset ownership and CDN invalidation. |
| Cleanup | `CRON_SECRET` protects `/api/cron/service-request-recovery`. The route declares a 60-second maximum duration. Verify the selected plan's limits, request body limits and scheduler cadence before enabling a schedule with authorization. |
| Vercel | No checked-in `vercel.json` was found. Confirm the linked project, selected Node runtime, execution limits, root directory and staging-only environment scope in the dashboard. |
| Backup | Configure Firestore managed exports or approved backups with restricted storage access. Document retention, recovery objectives and a restore drill into an isolated project. Independently confirm Cloudinary retention and export eligibility. A Firestore backup does not include Cloudinary asset binaries. |

Before release, use isolated records to verify stock concurrency, billed versus collected amounts, role and field isolation, admin revocation, search results, Workshop collection-group paging, equipment return and completion protection, 10-second undo and expired restore rejection, durable cleanup retries, and public request upload and duplicate protection. Check keyboard operation and desktop, tablet and mobile layouts. An authenticated release review is still required.

## Release and rollback

Review the repository and remote before packaging the release. Run these commands only after reviewing the existing working tree and completing the outstanding scope and staging checks.

```powershell
git status --short
git diff --check
git diff
git remote -v
git branch --show-current
git add -p
git add -- ERP_2_0_IMPLEMENTATION_REPORT.md app/api/admin/search/route.js app/api/admin/workshop/route.js components/AdminSearch.jsx components/Workshop.jsx lib/adminRoles.js lib/csv.js tests/erp-core.test.mjs
# Review and stage the intended pre-existing untracked files listed by git status.
git diff --cached --check
git diff --cached --stat
git commit -m "Upgrade Cam Crew ERP administration and service operations"
git push origin HEAD
npx vercel whoami
npx vercel
```

Confirm the remote and preview project before the push and deployment steps. If a staging release fails, return traffic to the last verified deployment. Existing account IDs and records remain compatible. An older build may require a new login because it cannot interpret cookies containing the new role identifiers. Review template-only Admin access if restoring an older build, since it may apply implicit permissions. Use destructive restores only under a separate approved recovery procedure.
