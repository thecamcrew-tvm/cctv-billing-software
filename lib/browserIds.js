let nextTemporaryId = 0;

function browserUuid() {
  const browserCrypto = globalThis.crypto;
  if (typeof browserCrypto?.randomUUID === "function") return browserCrypto.randomUUID();
  if (typeof browserCrypto?.getRandomValues !== "function") return null;

  const bytes = browserCrypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // UUID version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC UUID variant
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function createTemporaryId() {
  return browserUuid() ?? `ui-row-${++nextTemporaryId}`;
}

export function createBrowserMutationId() {
  const id = browserUuid();
  if (!id) throw new Error("Secure random generation is unavailable in this browser. Retry using HTTPS or a supported browser.");
  return id;
}

export function createCustomerId() {
  return "C" + createBrowserMutationId().replaceAll("-", "").slice(-16).toUpperCase();
}
