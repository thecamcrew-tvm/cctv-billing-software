import test from "node:test";
import assert from "node:assert/strict";
import { bankValue, brandingVisibility, invoiceBranding } from "../lib/invoiceBranding.js";

test("branding visibility accepts boolean switches only and paths stay local", () => {
  const show = brandingVisibility({ invoiceBranding: { brands: "https://example.invalid", seal: false, other: true } });
  assert.deepEqual(show, { anniversary: true, brands: true, seal: false, bank: true });
  assert.equal(invoiceBranding.seal, "/invoice-assets/seal/company-seal.png");
  assert.equal(invoiceBranding.company, undefined);
  assert.deepEqual(invoiceBranding.strip.map(item => item.path), [
    "/invoice-assets/company/anniversary-logo.png",
    "/invoice-assets/brands/automation-anywhere.png",
    "/invoice-assets/brands/hikvision.png",
    "/invoice-assets/brands/cp-plus.png",
    "/invoice-assets/brands/tp-link.png",
    "/invoice-assets/brands/d-link.png",
  ]);
});

test("bank fields omit placeholders without dropping leading account zeroes", () => {
  for (const value of [null, "", "N/A", "XXXX", "Account number", "Your bank name", "Not configured"])
    assert.equal(bankValue(value), "");
  assert.equal(bankValue(" 00123456789 "), "00123456789");
});
