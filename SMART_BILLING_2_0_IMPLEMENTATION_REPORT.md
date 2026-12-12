# Smart Billing 2.0 implementation report

**Release verdict — HOLD, VERIFICATION REQUIRED.** The invoice editor and draft workflow were extended in the existing app. The full Smart Billing brief remains incomplete, and the new draft and finalization paths require authenticated Firestore staging verification.

## Completed scope

| Area | Implementation |
| --- | --- |
| Workspace | Edit, desktop split and full preview modes stay in the existing dashboard. Full preview has zoom and fit controls. The approved A4 invoice paper is reused. The sticky action bar retains Cancel, Draft, Preview, Print, Save and Save & Print and adds a PDF action and current total. |
| Customer and terms | Customer autocomplete includes ID, name, phone, company and email. Existing inline customer creation and historical customer and seller snapshots remain. The editor captures payment terms and an optional due date. The default invoice date is calculated in Kolkata time. |
| Catalogue and items | Search covers saved product metadata. Product Management can store SKU, barcode, brand and model. Keyboard selection and exact barcode entry use the same catalogue. Duplicate barcodes require manual selection. Re-scanning a product already on the invoice focuses its row. Catalogue services, custom items and duplicated rows use the existing browser-compatible row IDs. |
| Stock and discounts | The editor displays available stock separately from the printed invoice and checks combined quantities in thousandths. The existing Firestore transaction remains authoritative for stock changes. Fixed and percentage overall discounts are distributed in integer paise to the existing per-line discounts within the applicable cost floors. The backend calculates the final total from the item lines. |
| Payments | The existing Pending/Paid model and save transaction remain. Card and Cheque are accepted methods. The editor displays the amount received and balance for full and unpaid invoices. New invoices continue to use non-GST calculations. |
| Drafts | One server draft per authenticated invoice creator, plus opt-in debounced auto-save, resume, discard and conflict detection. Drafts store editor fields and item snapshots without a customer address or contact snapshot and strip purchase-price fields. The old browser draft can be loaded as a recovery source. New draft writes go to the server. |
| Finalization | Finalization still uses a transaction that creates the invoice document and adjusts stock. The transaction also validates the selected customer and, when given a draft revision, checks and clears that draft. The successful response drives the confirmation dialog. Manual WhatsApp sharing opens an encoded message for a valid customer phone and requires the user to send it. |
| Printing and PDF | Preview, saved View, Print, Save & Print and the PDF action use the same A4 document. Drafts carry a DRAFT mark. PDF uses the browser print dialog and its Save as PDF destination. The print job sets a filename hint using the invoice identifier or a draft prefix. Browser filename behavior may vary. |

## Files and API changes

- `components/Pages.jsx` adds billing editor controls, search and scan handling, stock and discount feedback, server draft actions, preview modes, shortcuts, and the success dialog.
- `app/bill/bill.css` adds screen-only preview scaling. The existing A4 print layout and table columns are retained.
- `lib/smartBilling.js` handles metadata search, exact barcode matching, combined stock checks, discount distribution, calendar-date validation and WhatsApp links.
- `app/api/billing/draft/route.js` adds an authenticated GET and revision-checked PUT at `/api/billing/draft`. Draft and revision are stored in `camCrewInvoiceDrafts/{adminId}`. Discard leaves a revision marker with an empty draft so an older tab cannot overwrite it with its previous revision.
- `app/api/billing/state/route.js`, `lib/billingRecordWrites.js` and `lib/store.js` carry optional draft revisions on a single invoice create. The invoice, stock and draft clear share the transaction. The server validates calendar dates, verifies customer existence and checks the accepted payment methods.
- `tests/smart-billing.test.mjs` adds calculation and search regression coverage.

The two existing authentication roles and permission identifiers are retained. The new draft endpoint uses the existing invoice creation grants and derives draft ownership from the authenticated session. No migration or production write was performed. Deployments should verify Firestore rules prevent direct browser access to the draft collection. The endpoint uses server-side access and needs no new composite index for its document lookups.

## Remaining scope and staging dependencies

- The billing store still loads the existing authorized catalogue collections. Search is richer and displays bounded results, while moving the editor to server-side paginated customer and catalogue queries remains open. Recent customers, sales-ranked products, alternative addresses, customer balances and price history remain open.
- A dedicated payment ledger, partial receipts, advance allocation, cheque clearing, payment references and reversals remain outside this increment. Pay-later continues to use Pending. Existing invoice permissions and field exposure need a separate financial permission review before release, including per-action rate, discount and payment grants and purchase-cost and profit isolation. An estimated margin UI is absent.
- Invoice IDs retain the existing numbering pattern. Transactional create rejects duplicate candidates. This increment does not allocate a new sequential number automatically after a collision across users.
- Standalone file-download generation is absent. The PDF action currently uses Save as PDF in the native print dialog to preserve the A4 layout and pagination. Browser-native PDF verification and physical-device printing are distinct checks.
- Quotation and Warranty modules are unavailable in this checkout. Service Request billing still needs an approved customer and billable-item mapping and an atomic duplicate-conversion guard. No charge is inferred from workshop or technical history.
- Optional editor enhancements still open include a mobile overflow menu, resizable split pane, scoped recent products and customers, and a configurable low-stock threshold workflow.
- Staging must verify authenticated Super Admin and restricted Admin sessions, customer and stock transaction behavior, duplicate and concurrent finalization, draft concurrency and permissions, supported payment status changes, and production Firestore rules. Review sensitive field access before enabling this increment for restricted billing users.

## Verification

- `npm test` passed all 16 tests. The suite covers non-GST and historical GST presentation, leading-zero HSN/SAC, decimal pricing and three browser ID paths. New checks cover metadata and barcode identity, combined fractional stock, discount distribution, date validation, and manual WhatsApp links.
- The isolated `npm run build` passed on Next.js 15.5.29. No standalone lint or type-check script is configured.
- Local HTTP requests without authentication received 401 for both draft reads and writes.
- Headless Chrome at desktop, tablet and mobile widths passed the workspace scenario with mocked draft and billing APIs. It covered sticky actions, cancel and unsaved-change navigation, custom rows with native UUID disabled, barcode entry, duplication and removal, leading-zero HSN/SAC, measured pricing, split previews and zoom, draft reload and auto-save, failed and duplicate-click submission, save confirmation, saved edit and edit cancellation, Print and the PDF action. Chromium produced a two-page A4 PDF for the long-invoice fixture. These checks do not exercise actual Firestore transactions or a physical printer.
- No Firebase Emulator, authenticated live Firestore test, live HTTPS test, external WhatsApp delivery, or physical printer test was performed.
