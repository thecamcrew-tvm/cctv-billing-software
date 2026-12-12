import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserMutationId, createTemporaryId } from "../lib/browserIds.js";

const uuid = "12345678-1234-4abc-8def-123456789abc";

function withCrypto(crypto, verify) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: crypto });
  try {
    verify();
  } finally {
    if (original) Object.defineProperty(globalThis, "crypto", original);
    else delete globalThis.crypto;
  }
}

test("prefers native randomUUID and preserves the Crypto receiver", () => {
  const crypto = {
    randomUUID() {
      assert.equal(this, crypto);
      return uuid;
    },
    getRandomValues() {
      assert.fail("The native UUID path should take precedence");
    },
  };
  withCrypto(crypto, () => {
    assert.equal(createTemporaryId(), uuid);
    assert.equal(createBrowserMutationId(), uuid);
  });
});

test("builds UUID v4 with getRandomValues when randomUUID is unavailable", () => {
  let calls = 0;
  const crypto = {
    getRandomValues(bytes) {
      assert.equal(this, crypto);
      assert.equal(bytes.length, 16);
      bytes.fill(0xff);
      bytes[0] = ++calls;
      return bytes;
    },
  };
  withCrypto(crypto, () => {
    assert.equal(createTemporaryId(), "01ffffff-ffff-4fff-bfff-ffffffffffff");
    assert.equal(createTemporaryId(), "02ffffff-ffff-4fff-bfff-ffffffffffff");
    assert.equal(createBrowserMutationId(), "03ffffff-ffff-4fff-bfff-ffffffffffff");
  });
});

test("issues distinct temporary IDs without browser crypto and rejects insecure mutation IDs", () => {
  const ids = [];
  for (const crypto of [{}, undefined]) {
    withCrypto(crypto, () => {
      for (let i = 0; i < 1000; i++) ids.push(createTemporaryId());
      assert.throws(createBrowserMutationId, /Secure random generation is unavailable/);
    });
  }
  assert.ok(ids.every((id) => /^ui-row-\d+$/.test(id)));
  assert.equal(new Set(ids).size, ids.length);
});
