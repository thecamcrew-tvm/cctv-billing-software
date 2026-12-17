export const brandingControls = {
  anniversary: "Anniversary logo", brands: "Brand logos", seal: "Company seal", bank: "Bank details",
};

export function brandingVisibility(settings) {
  return Object.fromEntries(Object.keys(brandingControls).map(key =>
    [key, settings?.invoiceBranding?.[key] !== false]));
}

export const invoiceBranding = {
  strip: [
    { group: "anniversary", name: "Anniversary", path: "/invoice-assets/company/anniversary-logo.png" },
    { group: "brands", name: "Automation Anywhere", path: "/invoice-assets/brands/automation-anywhere.png" },
    { group: "brands", name: "Hikvision", path: "/invoice-assets/brands/hikvision.png" },
    { group: "brands", name: "CP PLUS", path: "/invoice-assets/brands/cp-plus.png" },
    { group: "brands", name: "TP-Link", path: "/invoice-assets/brands/tp-link.png" },
    { group: "brands", name: "D-Link", path: "/invoice-assets/brands/d-link.png" },
  ],
  seal: "/invoice-assets/seal/company-seal.png",
};

export function bankValue(value) {
  const text = String(value ?? "").trim();
  return /^(?:[-.\s]+|n\/?a|none|null|undefined|not (?:available|configured|provided|set)|x+|0+|(?:enter|your|sample|example|dummy)\b.*|account (?:number|name)|bank name|branch|ifsc(?: code)?|upi id)$/i.test(text) ? "" : text;
}
