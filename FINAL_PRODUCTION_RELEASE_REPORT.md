# Final production release report

**Local development readiness: PASS. Production release: HOLD.** Work was performed in the original `cam-crew-billing` project. The production index inventory, production reconciliation counts, approved corrections and release authorization are still pending. No cloud database, index, Git remote or deployment was modified or contacted for verification.

## Completed work

- Audited the Firestore query shapes in `app` and `lib` and compared them with the existing index manifest. The three existing composites cover stock history. No local index additions or removals were needed.
- Added a read-only reconciliation CLI using the same normalization and SHA-256 registry keys as Product Management. An authorized Product Management edit can now assign a number to a legacy product whose prior number is absent or invalid. The normal duplicate check and transaction still apply.
- Preserved the stock history query while extracting its filter construction for regression tests. A Kolkata end date includes the entire business day.
- Added regression coverage for number normalization, conflicts, missing numbers, repeatable reconciliation, registry seeding idempotency, historical invoice amounts, and all stock history filter shapes.

## Index inventory

| Collection or scope | Feature and query | Index requirement |
| --- | --- | --- |
| `camCrewStockMovements` | No equality filter. Optional range on `createdAt`. Sort `createdAt DESC, __name__ DESC`. | Collection single-field `createdAt DESC`, including the default descending document key. |
| `camCrewStockMovements` | `productId ==`, optional date range, same sort. | Collection composite `productId ASC, createdAt DESC, __name__ DESC`. |
| `camCrewStockMovements` | `type ==`, optional date range, same sort. | Collection composite `type ASC, createdAt DESC, __name__ DESC`. |
| `camCrewStockMovements` | `productId ==` and `type ==`, optional date range, same sort. | Collection composite `productId ASC, type ASC, createdAt DESC, __name__ DESC`. |
| `camCrewProducts`, `camCrewProductNumberRegistry`, `camCrewProductCategories`, `camCrewCategoryNameRegistry` | Catalogue reads, projected number scan, deterministic claims and category list. Only the category list sorts by `name ASC`. | No composite. Category list uses collection single-field `name ASC`. |
| `camCrewInvoices`, `camCrewCustomers`, `camCrewProducts` | Invoice management, dashboard and catalogue views use collection reads, direct document IDs and client-side summaries. Admin search uses one ascending field per prefix query. | No composite. Search fields are invoice document ID or `customerName`, customer `name` or `phone`, product `name`, `number` or `hsnSac`. |
| `billingClientRequests` | Service list and notifications sort `createdAt DESC, __name__ DESC`, with document cursors. Admin search uses `reference ASC` or `name ASC` independently. | No composite. Preserve the corresponding collection single-field indexes. |
| `privateNotes`, `statusHistory` | Service detail sorts independently by `createdAt DESC` or `changedAt DESC`. | Collection single-field indexes. |
| `collectedEquipment` | Active equipment ranges and sorts on `activeReturnDate ASC`, then document ID ascending. Returned equipment ranges and sorts on `returnedAt DESC`. Deletion guard filters `state ==`. Workshop scans the collection group by document ID only. | No application-field composite. Preserve the collection-scoped indexes and smoke-test the key-only collection-group query in cloud. |
| `billingClientRequestAssetJobs` | Recovery ranges and sorts by `dueAt ASC`. | Collection single-field index. |
| `camCrewSubAdmins`, `camCrewAdminActivityLogs` | Admin login and uniqueness use `email ==`. Account and activity lists sort independently by `createdAt DESC`. | Collection single-field indexes. Other session, audit and administrative lookups use direct keys or writes. |

The emulator returned the expected results for all four stock-history shapes with date bounds, boundary timestamps, identical-timestamp pagination and an unfiltered scan. It also exercised catalogue, category, invoice prefix, service lists and histories, equipment, recovery, staff and audit query shapes. This repository has a Firestore index manifest and no production Firebase CLI alias or deployment configuration. Export and compare the actual cloud index inventory before applying changes, including field exemptions and any indexes managed outside this repository. The emulator does not enforce composite indexes. The document key defaults to the last sort direction. [Firestore index overview](https://firebase.google.com/docs/firestore/query-data/index-overview) · [Emulator indexing limitations](https://firebase.google.com/docs/emulator-suite/connect_firestore)

## Product-number dry run

The [fixture dry-run report](PRODUCT_NUMBER_DRY_RUN_REPORT.json) contains eight synthetic products and three existing claims. It identified one normalized duplicate group with both case and whitespace variants, one missing number, one empty number, one invalid number type, one invalid stock record, one malformed claim, one ownership conflict and two reserved numbers. The only eligible create-only claim was `007`. No production counts are known.

After approval, run the CLI from this project using read-only Application Default Credentials and the verified production project ID:

```powershell
node scripts/reconcile-product-numbers.mjs --cloud-read-only APPROVED_PROJECT_ID
```

For a local run, set `FIRESTORE_EMULATOR_HOST` to the loopback emulator and use `--emulator demo-project-id`. The CLI uses a Firestore read-only transaction and emits JSON. It does not have an apply command. Its report is limited to the catalogue and registry fields needed for reconciliation. Treat production reports as operational data and store them outside the repository.

| Finding | Proposed resolution |
| --- | --- |
| Exact, case, or whitespace duplicate | Approve the product that keeps the number and provide a unique replacement for each other product. Keep their document IDs and invoice links. |
| Missing, empty, invalid or numeric number | Check the original source and assign the approved number as text. Never infer absent leading zeros from a numeric field. |
| Number already claimed by a different product | Reconcile ownership from the backup and transaction history. Do not replace the existing claim automatically. |
| Malformed claim or invalid product record | Inspect the stored fields and explicitly approve each repair. Keep surrounding records unchanged. |
| Old reservation | Keep the claim unless a separate business decision authorizes reuse. Old reservations can be intentional. |
| Clean product without a claim | Prepare only the claim addition. Existing matching claims are omitted from the plan. |

## Migration and rollback

Legacy records remain readable without a backfill. An optional registry backfill only creates missing claims for reviewed, unambiguous numbers. Snapshot and preserve IDs, names, numbers, categories, selling and purchase prices, stock and allocated stock, and historical invoice references before any operation. Compare those fields after rehearsal and after any approved run. Existing invoices, saved amounts and stock allocations must remain untouched by registry seeding.

1. Take a managed Firestore backup or export before an approved write window. Retain the index inventory, rollback application version and an operation manifest with prior values and document versions. Rehearse restoration on an isolated target.
2. Run the read-only audit. Re-run it immediately before approved changes. If data or ownership changed, stop and reconcile. Quiesce relevant catalogue writes or enforce read-and-create preconditions transactionally per claim.
3. Apply only separately approved corrections. Create a missing claim only if the same document still owns the verified number and no claim exists. Treat an identical claim as complete on retry. Halt on a changed product or differing claim. Re-run the audit afterward and record counts. The fixture tests simulate this create-only plan and verify that the second dry run proposes no repeat writes. No migration writer was added or run.
4. For rollback, pause affected writes and compare the change manifest with current versions. Restore only approved changes still matching the applied versions. Keep other claims and all invoice and stock records intact. After multi-unit billing activity, reconcile allocations before returning to a writer that lacks conversion snapshots. Rehearse a managed restore separately before using it as disaster recovery.

The verified pre-integration source backup remains at `C:/Jasim/Billing project/update/cam-crew-billing-pending-integration-backup-20261212-161821-679`. It predates the full integration and should not be used as a routine production application rollback. Preserve the current pre-release application revision and the last deployed artifact separately before release.

## Verification and security

- **Automated tests:** 30 passed, including all 24 pre-existing tests. Added coverage for normalized identifiers, conflicts, repeatable registry reconciliation, historical custom charges and stock history queries. The writer regression also checks that an authorized number correction preserves zero stock and leading zeros.
- **Production build:** passed and generated 14 static pages in a separate temporary output directory using synthetic configuration.
- **Chrome:** the production-built original project ran with a local Firestore emulator. Super Admin and an authenticated restricted Admin both saw read-only metre and roll rates. The restricted Admin could not access Quick Add. Product Management, date/type history, desktop and mobile billing, saved GST and non-GST viewing and a multi-page A4 PDF passed. Cross-browser print parity was outside this verification.
- **Emulator transactions:** concurrent number claims and invoice sales, rate and conversion tampering, permissions and cost redaction, service-to-invoice, duplicate finalization, historical import, authorized invoice deletion and exact-once stock restoration passed. Repeated CLI dry runs returned identical JSON and left catalogue stock and claim counts unchanged. Production authentication credentials and records were not used.

## Exact release sequence after approval

1. Confirm the production project ID, database and application environment with the owner. Use the Firebase console and export the index inventory with `firebase firestore:indexes --project APPROVED_PROJECT_ID --database "(default)"` for comparison with the local manifest. Verify build status in the console. [Firebase CLI reference](https://firebase.google.com/docs/cli)
2. Obtain approval for the index diff. Prefer creating only missing composites in the console. For a CLI deployment, merge the cloud inventory with the required local definitions in a reviewed indexes-only configuration. Run `firebase deploy --only firestore:indexes --project APPROVED_PROJECT_ID --config APPROVED_INDEX_CONFIG.json` after approval. Keep existing composites and overrides, reject deletion prompts, and wait for all required definitions to become enabled. Run approved read-only query checks with all filter combinations. [Manage indexes](https://firebase.google.com/docs/firestore/query-data/indexing) · [Index configuration reference](https://firebase.google.com/docs/reference/firestore/indexes)
3. After authorization for production reads, run the reconciliation dry run and obtain written product-by-product decisions. Rehearse, back up and apply approved corrections or claims only after separate write approval. Verify legacy data and the final report.
4. Deploy the approved application revision only after the index and reconciliation sign-offs. Check dashboard, catalogue, service billing, prices, stock history, invoice view and print. Exercise any write smoke checks in staging or with explicitly approved production fixtures. Watch error rates and stock reconciliation. Use the prepared rollback artifact if necessary.
5. Mark production READY only after the cloud index checks, legacy reconciliation and release approvals are recorded. No index deployment, migration, renaming, deletion, commit, push or Vercel deployment occurred during local preparation.

