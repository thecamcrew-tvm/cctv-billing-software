# Service Requests to Invoice implementation report

**Release verdict — HOLD, VERIFICATION REQUIRED.** The core linkage and shared-editor conversion flow are implemented. Firestore staging verification and several requested workflow extensions remain open.

## Delivered workflow

- Eligible In Progress and Completed requests offer Convert to Invoice in the table menu, cards, Kanban and detail drawer. The conversion dialog displays the request details. Continue opens the existing Smart Billing editor, where the user enters and validates actual labour, service and part charges with the existing product search and invoice item table. No charges are inferred from technical or custody history.
- A valid linked customer takes precedence. A single exact normalized phone match can prefill the customer. Ambiguous matches require selection. The existing Add Customer dialog offers the request contact values for explicit review, and finalization verifies customer existence and any existing service customer link.
- Service drafts have a separate server key and revision. They preserve the existing regular sales draft. The dashboard URL carries only the service identifier, and the authenticated draft endpoint reloads the request and its saved draft. The linked-service panel provides a route back to the request.
- Finalization checks the service state, linked customer and draft revision in the existing invoice transaction. It creates the invoice, adjusts stock, links the service, clears the service draft and records the audit event. Concurrent finalizations compete on the same service record. Failed stock validation leaves the draft and stock intact.
- Table and drawer billing status use the service's linkage and the actual invoice when the user may view it. The service API batch-reads status for the requested page and reads authorized billing amounts only for the request detail. Authorized users can continue drafts and open, print or save the linked invoice as PDF using the shared A4 template. Existing paid and unpaid changes reflect in the linked view. Linked financial records are protected from ordinary invoice deletion, and service deletion is blocked while an active draft or linked invoice exists.

## Files, API and database

| Area | Paths |
| --- | --- |
| Dashboard handoff and shared billing editor | `app/admin/dashboard/DashboardClient.jsx`, `components/Pages.jsx`, `lib/store.js` |
| Service actions and billing indicator | `components/ServiceRequests.jsx`, `components/ServiceWorkspace.jsx`, `components/ServiceRequestDrawer.jsx` |
| Service list, detail and deletion guard | `app/api/admin/client-requests/route.js`, `lib/serviceRequestRecovery.js` |
| Scoped drafts and atomic invoice finalization | `app/api/billing/draft/route.js`, `app/api/billing/state/route.js`, `lib/billingRecordWrites.js` |
| Shared eligibility, customer matching and status logic | `lib/serviceInvoice.js`, `tests/service-invoice.test.mjs` |

- Existing draft GET and PUT accept an optional service identifier. Linked finalization uses an explicit `serviceRequestId` and revision in the existing billing POST endpoint. Requests must pass the existing invoice creation and service view grants.
- Service draft documents use `camCrewInvoiceDrafts/service:<id>`. The existing request gains `billingDraftActive` and, after finalization, `billingInvoiceId`. New service invoices carry `serviceRequestId`, the server-copied reference, source type and creator information. Creation, first draft save and existing payment-status changes write to the existing admin audit collection.
- Existing invoice permissions, two-role authentication, HSN/SAC, non-GST pricing, decimal quantities, stock allocations, and customer snapshots are reused. Settled amounts remain restricted to users who can view the linked invoice. Service status, photos, private notes, workshop custody and technical history retain their existing implementation.
- The new linkage uses document lookups and needs no new composite index. Existing unlinked documents require no modification. Any future backfill should verify historical relationships before setting links. No production migration or write was run. Staging should validate Firestore rules and restricted Admin grants. No Firestore rules or index configuration is checked into this workspace.

## Verification

- All 19 automated tests passed, including new service eligibility, customer matching and billing status tests.
- An isolated in-memory transaction exercise ran the actual billing write code. It covered insufficient-stock rollback, competing finalizations, 75.5 metres deducted from 305 metres, custom labour without stock allocation, atomic draft clearing, linked invoice deletion protection, and the existing Paid update with its audit event. It does not exercise Firestore retry semantics.
- Chrome with mocked service and billing HTTP responses covered In Progress conversion, hiding conversion for a New request, cancelling the dialog, customer prefill, catalogue and labour lines, draft recovery after reload, non-GST A4 preview with leading-zero HSN/SAC, Save & Print, one-page PDF generation, and navigation from the service drawer to the linked invoice.
- The isolated Next.js 15.5.29 production build passed. The project has no standalone lint or type-check scripts. Local unauthenticated requests to the service list and linked draft routes returned HTTP 401. No authenticated live Firestore or physical-printer tests were performed.

## Remaining scope

- The initial dialog reviews the service details. Editable charge entry and live totals live in Smart Billing, rather than in a separate charge-table modal. There are no independent invoice tabs in this checkout. A service draft is recoverable once saved, and does not share the sales draft record.
- Server-side filtering across the complete service dataset by billing status remains open. The current service pagination and filters retain their existing behavior.
- The existing financial model supports Pending and Paid. A partial-payment ledger, advances, reversals, credits, refunds, archives and replacement billing require the ERP's financial workflows. Billing events are in admin audit logs. A dedicated billing-history list in the service drawer remains open.
- No verified service or workshop stock-consumption ledger exists in the inspected implementation. Selected tracked products go through the existing invoice stock allocation and customer-owned workshop equipment is never auto-imported. An externally recorded prior deduction cannot yet be reconciled.
- Staging still needs authenticated restricted-Admin tests, actual Firestore conflict retries, equipment deletion and Undo regression verification, and financial records and permissions checks. PDF uses the application's existing browser Save as PDF workflow.
