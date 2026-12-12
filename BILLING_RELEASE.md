# Billing units and invoice snapshots

## Stored fields

Products in `camCrewProducts` retain `price`, `salePrice`, `purchasePrice`, and `stock`. The catalogue stores `hsnSac` as text, `unit` as a stable identifier, and `customUnit` when needed. Blank stock leaves a product untracked. Service-category items do not deduct stock. A product with no saved unit defaults to Nos for existing count-based stock. Check the physical unit before editing an older product with fractional or ambiguous stock.

New invoice lines in `camCrewInvoices` snapshot `productId`, product number, description, `hsnSac`, `unit`, `customUnit`, `qty`, `price`, line discount, and net `amount`. Measured quantities support three decimal places. Rates and discounts use two decimal places. Invoice amounts are computed in paise by the server. Existing invoice totals, codes, and tax data stay on their historical documents. Taxable historical invoices remain printable and accept payment updates under the existing permissions.

## Inventory

The billing API transaction stores an invoice's `inventoryAllocations` in thousandths of its unit and updates product `stock` and `allocatedStock`. An edit applies the difference between the old and new allocations. Deleting an invoice through the existing cancellation path releases the allocation. A duplicate create or stale edit cannot deduct stock twice. Keep an allocated product's inventory unit and stock tracking in place.

Inventory-backed invoice rows use the product's stock unit. Meter-to-foot and roll-to-meter conversions require an explicit conversion model and are unavailable. Record physical stock in the unit actually sold before issuing measured invoices.

Older invoices had stock warnings only. Existing records have no allocation ledger, so viewing, editing or deleting them does not retroactively deduct or restore stock. No destructive migration, collection rename, rule change, or new composite index is needed.

## Preview checks

Use isolated billing and Firebase data. Create or edit a measured product with an HSN/SAC beginning with zero. Save an invoice with a fractional quantity, verify the canonical total and stock, then change the product code and confirm the issued invoice keeps its original code. Edit the invoice quantity, test insufficient stock, and delete a synthetic invoice to confirm stock release. Print a long invoice to A4 and inspect its PDF. Include an older taxable invoice in the checks and confirm its recorded total and GST remain unchanged.
