# Production read-only verification report

**Production recommendation: HOLD.** The repository points to Firebase project `cam-crew-da27f` and its default Firestore database. Cloud authorization prevented independent verification of the project, composite indexes, and product records.

## Project identity and access

The repository's server and client project ID settings agree on `cam-crew-da27f`. The Cloud SDK default project differed, so every cloud request explicitly named the repository's project. Google Cloud project metadata returned a permission error using the active Cloud SDK account. Separate Application Default Credentials were available, but authenticated GET requests for project metadata, the default Firestore database and the stock movement index list all returned HTTP 403 `PERMISSION_DENIED`. Neither denial establishes that a resource is missing. The production identity remains unconfirmed by cloud metadata. No credentials were included in this report.

## Required stock-history indexes

The local file declares the following collection-scoped composites for `camCrewStockMovements`.

| Local index fields in order | Production status |
| --- | --- |
| `productId ASC, createdAt DESC, __name__ DESC` | Unknown. Index list denied. |
| `type ASC, createdAt DESC, __name__ DESC` | Unknown. Index list denied. |
| `productId ASC, type ASC, createdAt DESC, __name__ DESC` | Unknown. Index list denied. |

No production comparison could be completed. Existence, correctness and READY or building state remain unknown for each definition. The local manifest was unchanged. [Google Cloud read-only composite index listing](https://docs.cloud.google.com/sdk/gcloud/reference/firestore/indexes/composite/list)

## Product-number reconciliation

Inspected `scripts/reconcile-product-numbers.mjs` and `lib/productNumberRegistry.js`. The CLI uses only two projected reads in a Firestore transaction with `readOnly: true`. Reconciliation performs in-memory comparisons and prints JSON. The script has no write path or apply mode. Normalization trims outer whitespace, folds case, and retains leading zeros in textual identifiers.

The production dry run was stopped before reading catalogue records because safe production access and project identity could not be verified. All requested counts remain unknown, including products, valid numbers, duplicate numbers, missing or empty numbers, invalid numbers, normalization conflicts, registry conflicts and products needing reconciliation. The existing synthetic report contains no production findings.

There are no record-specific corrections or confirmed migration operations to propose yet. After an authorized dry run, identify the product that should retain each conflicting number, propose approved replacements as text, and review registry ownership before proposing any claim changes. Preserve document IDs, historical references, stock and allocations. Any eventual write requires separate approval.

## Admin Management Delete feature

**Pending.** The current Sub-Admin account route has no DELETE handler. The management interface has no Delete Sub-Admin confirmation or deletion flow. The requested implementation report is absent, and no deletion test results were found. No production account was deleted or tested.

## Remaining release blockers

Provide an existing read-only identity that can read the configured Google Cloud project and default Firestore database metadata, list composite indexes, and query the catalogue and product-number registry. Confirm the production project, repeat the index comparison, and run the reconciliation CLI. Production remains HOLD until the required indexes are verified READY and the reconciliation findings and any proposed corrections are reviewed and approved.

No production writes, index operations that change resources, migrations, account or product deletions, commits, pushes, or deployments were performed.
