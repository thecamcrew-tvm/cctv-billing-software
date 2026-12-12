# Cam Crew ERP — Product & Inventory Module Audit

## 1. Executive summary and readiness

**HOLD FOR INVENTORY AND ACCESS-CONTROL HARDENING.** Catalogue CRUD, measured stock and non-GST invoice snapshots are implemented. The release risks are purchase-cost exposure, missing transactional identifier uniqueness, stock tracking changes around historical invoices, and permanent deletion of ordinary finalized invoices.

This is a static audit of the original checkout at C:/Jasim/Billing project/update/cam-crew-billing. The separate V2 copy was outside this audit. No browser, device, live Firebase, migration or production-data tests were performed.

## 2. Architecture and file inventory

| File and lines | Active function or component | Responsibility |
| --- | --- | --- |
| components/Shell.jsx:47, app/admin/dashboard/DashboardClient.jsx:29–52,114 | Inventory navigation, page eligibility, Products registration | Product entry and global-search handoff |
| components/Pages.jsx:43,1606–1849 | blankProduct, Products, begin, save, remove | Defaults, search, Add/Edit modal, permission-aware controls and table |
| components/Pages.jsx:46–78,402–1530 | NewInvoice, productInvoiceRate, productStockWarning, addProduct, replaceItem | Product selection, pricing, snapshots and inventory preflight |
| components/billing/BillingUnitFields.jsx:1–16, lib/billingItems.js:1–123 | BillingUnitFields, validateUnit, validateHsn, paise, quantityMilli, linePaise, catalogSnapshot | Unit, price, stock, HSN/SAC and snapshot rules |
| components/billingDiscountLimit.js:13–66, lib/smartBilling.js:13–54 | productPurchasePrice, isServiceProduct, lineDiscountError, searchBillingProducts, exactBarcodeMatches, invoiceStockWarnings | Cost limits, classification, search, barcode and combined availability |
| lib/store.js:49–62,87–105,174–218 | readOldData, mirror, diffRecords, StoreProvider.update | Browser compatibility mirror, queued API writes, expected-stock comparison and UI update |
| app/api/billing/state/route.js:21–86,102–162 | visibleState, GET, POST | Billing/catalogue reads and grant-checked write dispatch |
| lib/billingFirestoreModel.js:4–51, lib/firebaseAdminBilling.js:1–52 | SECTION_COLLECTIONS, readBillingState, getBillingDb | camCrewProducts and Firebase Admin connection |
| lib/billingRecordWrites.js:13–101,104–226 | normalizedProduct, invoiceItems, saveBillingRecords | Normalization, product CRUD, invoice allocations and payment-only updates |
| app/api/admin/search/route.js:10–40, components/AdminSearch.jsx | Global product search | Separate permission-filtered prefix search by name, number and HSN/SAC |
| app/api/billing/draft/route.js:16–87, lib/serviceInvoice.js, components/ServiceRequests.jsx | Drafts and linked service invoices | Shared catalogue and finalization, with separate draft keys |
| app/bill/BillClient.jsx:190–265,350–400,549–609,856–995,1041, app/bill/page.jsx, app/bill/bill.css | Catalogue selection during saved-invoice editing and shared invoice renderer | Snapshots, existing A4 output and native Print / Save as PDF |
| components/Pages.jsx:268,363,1851,1917, components/Widgets.jsx | Dashboard, InvoiceDetails, Payments, Reports | Product counts and billing projections. Payment-only updates reuse invoice records. |
| lib/adminPermissions.js:1–12,63–81, lib/billingServerAuth.js, lib/adminAudit.js | Permissions, session context and audit history | Independent backend authorization and audit event recording |
| app/api/billing/import/route.js:18–61 | Super Admin legacy import | Separate empty-database bootstrap workflow |
| components/Workshop.jsx, app/api/admin/workshop/route.js | Workshop custody | Customer equipment is separate from catalogue stock |
| components/billing/ProductCatalogSearch.jsx, lib/store.jsx, lib/data.js:1–23 | Previous picker and demo store | No current callers found for the separate picker or JSX store. Review candidates. |

**Write path.** Product form → StoreProvider.update('products') → diffRecords → POST /api/billing/state → products permission → saveBillingRecords → Firestore transaction → stored-record response and audit. There is no standalone product CRUD route.

## 3. Add Product fields and Firestore schema

Defaults are at components/Pages.jsx:43. Fields and controls are at 1708–1721 and 1811–1845. Shared validations are at lib/billingRecordWrites.js:17–32 and lib/billingItems.js:1–73.

| Label / key | Input and Add default | Required, validation and storage | Other usage |
| --- | --- | --- | --- |
| Product Number / number | Manual text, blank | Required. UI trims and checks case-insensitively. Server checks nonempty string. Stores string. | Search, invoice line reference |
| Product Name / name | Manual text, blank | Required nonempty string. UI trims. | Search, invoice description |
| Category / category | Manual text, CCTV Cameras | Optional. No enum or category-specific validator. Stores string. | Search and service classification |
| SKU / sku | Manual text, blank | Optional string. No format or uniqueness validation. | Invoice metadata search |
| Barcode / barcode | Manual text, blank | Optional string. No uniqueness validation. Text preserves leading zeros. | Invoice exact barcode search |
| Brand / brand | Manual text, blank | Optional string without property-specific validation. | Invoice metadata search |
| Model / model | Manual text, blank | Optional string without property-specific validation. | Invoice search and result metadata |
| Purchase Price / purchasePrice | Manual number, blank | Optional INR number or null. Nonnegative, at most two decimals. | Discount floor and cost display |
| Unit Rate / price | Manual number, blank | Form substitutes zero for blank. Nonnegative INR number, at most two decimals. | Selling fallback and legacy cost fallback |
| Sale Price / salePrice | Manual number, blank | Optional INR number or null. Nonnegative, at most two decimals. Explicit zero is preserved. | First-choice selling rate |
| Available Stock / stock | Manual number, blank | Optional absolute number or null. Backend permits zero and enforces the unit's precision. Browser minimum mismatch documented below. | Availability and allocation |
| HSN/SAC / hsnSac | Manual text, blank, numeric keyboard | Optional digit string, up to eight digits. Leading zeros survive string input. Legacy hsn is a read fallback. | Search, invoice line snapshot, view and print |
| Unit / unit | Manual select, nos | Recognized enum required on current form submissions. Omitted legacy units can be normalized. | Stock and invoice quantity precision |
| Custom Unit / customUnit | Conditional manual text, blank | Required when unit is custom. Trimmed string up to 32 characters and no control characters. Empty for standard units. | Label and exact compatibility |
| Internal ID / id | Automatic, no field | Browser generates a string using the P prefix and Date.now(). API requires the matching document ID. | References and allocation keys |
| Allocated Stock / allocatedStock | Automatic, no field | Server-owned integer thousandths, initialized at zero and adjusted transactionally. | Edit, deletion and allocation protections |

The shared decimal parser caps inputs at 1 billion. This is the observed schema for camCrewProducts, not a closed write schema. normalizedProduct spreads prior and submitted fields before overriding normalized fields. No separate opening-stock, product type, image, reorder threshold, movement history or location fields are implemented in this form.

## 4. Identifier and concurrency audit

The business product number is manually entered. The UI checks its normalized value only against loaded products, while the server prevents collisions only on the Firestore document ID. Two users can submit identical business numbers under different IDs. Names may duplicate. Neither SKU nor barcode has server-side uniqueness or normalization. The scanner identifies ambiguous exact barcodes for manual disambiguation, which leaves the catalogue duplicates in place.

The form has no in-flight save latch. Since StoreProvider computes the operation against current queued state, repeated submits can enqueue separate IDs. A same-millisecond ID can instead be interpreted by the client diff as a set or no-op. This is a source-derived risk, not a timed reproduction. The existing expected-stock check protects against replacing an independently changed quantity. Metadata edits with the same stock have no revision guard.

## 5. Pricing and historical invoices

New selection uses salePrice when explicitly present, including zero, and falls back to price. Legacy products can interpret that same price as the cost floor when a separate sale price is set and no explicit cost exists. The catalogue validates individual amounts but permits saving a sale price below cost. Invoice validation can later reject that price for a physical item. A recorded zero amount is similarly subject to the cost rule.

Both editor and server enforce line discount limits. Physical items with no recognized cost cannot receive a positive discount under the current floor rules. Services may discount up to gross. The server recalculates money in paise from validated quantities, rate and discount. No dedicated permission-scoped profit calculation or valuation report was found.

Saved invoices snapshot product ID, description, number, rate, purchase cost, HSN/SAC, unit, quantity, discount and amount. Catalogue price changes affect new selections while saved View and Print use the recorded invoice values. Editing a non-GST historical invoice rereads the product and current cost, which can reject a formerly valid rate. The writer preserves matching historical HSN/name snapshots. Historical GST records are guarded from ordinary edits. Deleted products can still render from saved lines but may block invoice editing.

## 6. Inventory, categories and units

| Operation | Verified source behavior | Limitation |
| --- | --- | --- |
| Opening and manual stock | Initial available value is entered on create. Edit replaces the absolute value and compares expected stock | No movement history, reason field, or separate opening quantity |
| Invoice creation | Aggregates by product ID in integer thousandths. Validates and deducts tracked stock inside the transaction | Null stock bypasses allocation. Drafts do not post stock. |
| Invoice editing | Reconciles prior and new allocations transactionally. Legacy invoices without allocation arrays remain on their legacy path | Explicit migration policy is needed before changing historical tracking. |
| Invoice deletion | Ordinary finalized invoices may be deleted and stored allocations restored. Linked service invoices are blocked. | No separate financial reversal workflow. |
| Product deletion | Blocked with allocatedStock above zero | Not a historical-reference check. Older or untracked invoice lines can still reference the product. |
| Negative and low stock | Server rejects oversell. The editor can warn on combined quantities, and zero stock is highlighted. | No configurable reorder threshold or alerts. |
| Services and equipment | Catalogue services and custom charges skip physical allocation. Workshop custody is separate. | Product/service classification depends on category text. |

Categories are free text. CCTV Cameras is the default, and there is no category entity or category-based form behavior. The authoritative service check accepts service, service followed by a space, or strings starting with services. Some search and stock-warning paths use a broader starts-with-service rule. No explicit tracking switch or conversion factors exist.

Units are Nos, Meter, Feet, Centimeter, Roll, Box, Set, Pair, Pack, Square Feet, Square Meter, Kilogram, Hour, Day, Job, Service and Custom Unit. Nos, Roll, Box, Set, Pair, Pack, Job and Service are restricted to whole numbers. Other units accept up to three decimal places. Stock may be zero and invoice quantity must be positive. Tracked goods must use compatible units. HSN/SAC is independent of GST, and numeric legacy values cannot restore zeros lost before storage.

## 7. UI, accessibility and confirmed defects

The modal at components/Pages.jsx:2155 is shared across workflows. The Product form has one column on narrow screens and two at the sm breakpoint. The table is horizontally scrollable under app/globals.css:132. Field and action accessible names exist. The shared modal lacks the semantic dialog, Escape handling, focus trap and focus restoration implemented in the specialized service modal. Desktop and physical mobile layouts were not tested.

The catalogue search matches number, name, category, price and stock strings. It omits SKU, barcode, brand, model and HSN/SAC from the product-table search. There are no category or status filters or pagination here. The store supplies global loading and error feedback. The table has an empty state. The modal closes on success but has no busy save state, product-specific success feedback or inline server errors.

| Finding | Evidence | Effect |
| --- | --- | --- |
| Browser rejects zero stock | Pages.jsx:1824–1825 applies stock quantity attributes after the zero minimum. BillingUnitFields.jsx:15 supplies a positive minimum | Zero is valid on the server but can fail browser validation. |
| Business identifier race | Pages.jsx:1647–1652,1685 and billingRecordWrites.js:104–128 | Duplicate business numbers remain possible. |
| Stale metadata edit | Pages.jsx:1623–1639 and billingRecordWrites.js:17–23 | Same-stock writes can overwrite intervening metadata edits. |
| History depends on current catalogue | billingRecordWrites.js:35–63,158 | Deletion or new cost floors can block historical invoice edits. |
| Overlapping stock and search logic | Pages.jsx:57–76,1618–1621, BillClient.jsx:190–265, smartBilling.js:13–54 | Warning and classification behavior can drift. |
| Oversized shared component file | Pages.jsx:1606–1849 | Product UI and persistence logic are mixed into unrelated screen code. |

## 8. Permissions, Firebase and data security

The two roles are superadmin and admin. The dashboard gates Product page access with products.view. The UI independently exposes create, edit, and delete controls. The API independently maps product operations to products.create, products.update and products.delete. Super Admin authorization is centralized in lib/adminPermissions.js.

**Purchase-cost exposure:** visibleState returns full product documents to catalogue viewers and invoice creators. There is no dedicated cost read/write grant or field allowlist in that path. Product updates can change cost, and Unit Rate can reveal the cost in older two-price records. Whole invoice responses also carry stored cost fields. This is confirmed in source. Which users currently hold these grants was not audited.

**Schema and performance:** normalizedProduct merges arbitrary submitted fields before overriding normalized fields. readBillingState loads full collections before projecting permissions. The client refreshes on focus and every 30 seconds while visible. A browser-wide state mirror supports older print and migration flows. No same-browser account switching test was performed.

Billing mutations use Firebase Admin and write administrative audit records. Firestore deployment rules, indexes, existing data and migration history were not inspected. The stock quantity and unit rules are server-side, while identifier uniqueness beyond Firestore document ID is client-only. There is no immutable movement ledger.

## 9. Module dependency effects

- **New Invoice and Service Request conversion:** Use the same catalogue and allocation transaction. Product IDs and HSN/SAC snapshots survive conversion. Labour does not allocate stock.
- **Draft recovery:** Does not change stock. A previously selected product can become unavailable or change its HSN/SAC by finalization.
- **Invoice View, Edit, Print and PDF:** Views use the original snapshots and approved A4 layout. Edit can reread current catalogue data. Print and PDF use browser printing.
- **Dashboard and Reports:** Display product counts and invoice totals, without an independent stock valuation or verified margin report.
- **Payments:** Change invoice status and method. Payment-only writes preserve allocations.
- **Workshop:** Tracks customer-owned equipment. Custody does not prove company spare-part consumption.

## 10. Prioritized Product & Inventory 2.0 plan

| Priority | Recommendation and affected files | Complexity and dependencies | Risk and benefit |
| --- | --- | --- | --- |
| **P0** | Cost-field allowlists, grants and mutation validation in billing/state, billingRecordWrites and adminPermissions. Replace unscoped cache reads in store and standalone bill | High. Requires approved cost policy and isolated permission/print tests | Protects purchase costs and account isolation. Preserve authorized pricing workflows. |
| **P0** | Protect finalized and paid invoices in billingRecordWrites and Pages.jsx | Medium to block, high for reversal. Requires accounting and stock policy | Retains invoice and stock history. |
| **P0** | Transactional normalized identifier claims and stable server IDs in billingRecordWrites and billingFirestoreModel | High. Requires duplicate inventory, normalization policy and migration rehearsal | Prevents duplicate product numbers. Preserve existing document IDs and invoice links. |
| **P1** | Correct stock minimum, add save latch, metadata revision and conflict feedback in Pages.jsx, BillingUnitFields, store and billingRecordWrites | Medium. Requires native form and concurrent edit tests | Allows zero stock and protects against repeated saves and stale metadata. |
| **P1** | Explicit service/type tracking and archival in catalogue and invoice paths | High. Depends on historic allocation audit | Protects previous references and avoids accidental tracking changes. |
| **P2** | Unify selling price, cost fallback and service classification helpers | Medium. Depends on compatibility tests for older invoices | Clarifies prices and keeps billing warnings consistent. |
| **P2** | Bounded catalogue search, movement history and configurable low-stock threshold | High. Depends on indexes, query measurements and adjustment rules | Reduces payloads and makes inventory adjustments traceable. |
| **P3** | Extract accessible Product editor and catalogue table from Pages.jsx with grouped fields, inline errors, keyboard navigation and progress states | Medium. Depends on UI regression tests | Improves day-to-day billing and accessibility without changing calculations. |
| **P4** | Evaluate categories, multi-location stock, serial/batch tracing and purchase intake | High. Depends on business requirements and a movement ledger | Adds optional operations after foundational protections. |

## 11. Proposed Add Product form structure

1. **Identity** — number, name, explicit product/service type, category, SKU, barcode, brand and model. Show normalized duplicate feedback.
2. **Billing** — selling rate, optional sale override, HSN/SAC and unit. Reveal custom unit conditionally and show cost only to authorized accounts.
3. **Inventory** — explicit tracking, opening stock on creation and available stock on edit. Use a separate adjustment workflow with reason once a ledger exists.
4. **Actions** — accessible Cancel and Save, progress, conflict messages and inline validation. Preserve entries on error.

## 12. Step-by-step roadmap and approval status

1. Confirm data-access, number normalization, catalogue archival and finalized invoice retention policies.
2. Add server shape and uniqueness controls using isolated test data. Dry-run any migration before changing duplicate or legacy records.
3. Fix zero stock and duplicate submission and add metadata revisions. Test contention, decimal stock, invoice edits and historical snapshots.
4. Add explicit tracking and movement history. Test allocations, restoration eligibility and idempotency before exposing reversals.
5. Introduce bounded API projections and search. Measure query counts and payload sizes in isolation.
6. Extract the form and test mobile, keyboard, service classification, barcode conflicts and the permission matrix.
7. Gate release on staging verification of Firebase rules, concurrent operations, cost isolation, historical invoice retention and service conversion.

Only this report was created. Recommendations await approval.

