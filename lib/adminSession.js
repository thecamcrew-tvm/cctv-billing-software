import { ROLES, normalizeStoredAdminRole } from "./adminRoles.js";

export const ADMIN_SESSION_COOKIE = "camcrew_admin_session";
export const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function hexFromBytes(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesFromHex(hex) {
  if (!/^[a-f\d]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value || "")) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function importSessionKey(secret) {
  if (!secret || secret.length < 32) return null;
  return crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]
  );
}

export async function createAdminSession(secret, identity = {}) {
  if (!Object.values(ROLES).includes(identity.role) || !identity.id ||
    (identity.role === ROLES.SUPER_ADMIN && identity.id !== "super-admin")) {
    throw new Error("Invalid administrator identity.");
  }
  const key = await importSessionKey(secret);
  if (!key) throw new Error("ADMIN_SESSION_SECRET must contain at least 32 characters.");
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iat: now,
    exp: now + ADMIN_SESSION_SECONDS,
    nonce: hexFromBytes(crypto.getRandomValues(new Uint8Array(16))),
    role: identity.role,
    id: String(identity.id),
    email: String(identity.email || "").slice(0, 254),
    name: String(identity.name || (identity.role === "admin" ? "Admin" : "Super Admin")).slice(0, 100),
    sessionVersion: Number.isInteger(identity.sessionVersion) ? identity.sessionVersion : 0,
  };
  const encoded = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`v2.${encoded}`));
  return `v2.${encoded}.${hexFromBytes(new Uint8Array(signature))}`;
}

export async function readAdminSession(token, secret) {
  if (typeof token !== "string" || token.length > 3000) return null;
  const [version, encoded, signature, extra] = token.split(".");
  if (version !== "v2" || !encoded || !signature || extra !== undefined || !/^[a-f\d]{64}$/i.test(signature)) return null;
  const key = await importSessionKey(secret);
  if (!key) return null;
  const signatureBytes = bytesFromHex(signature);
  if (!signatureBytes) return null;
  try {
    const valid = await crypto.subtle.verify("HMAC", key, signatureBytes, encoder.encode(`v2.${encoded}`));
    if (!valid) return null;
    const payloadBytes = fromBase64Url(encoded);
    if (!payloadBytes) return null;
    const payload = JSON.parse(decoder.decode(payloadBytes));
    const role = normalizeStoredAdminRole(payload?.role);
    const now = Math.floor(Date.now() / 1000);
    if (!payload || !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) ||
      payload.iat > now + 60 || payload.exp <= now || payload.exp <= payload.iat ||
      payload.exp - payload.iat > ADMIN_SESSION_SECONDS ||
      !role || (role === ROLES.SUPER_ADMIN && payload.id !== "super-admin") ||
      typeof payload.id !== "string" || typeof payload.email !== "string" ||
      !Number.isInteger(payload.sessionVersion)) return null;
    return { ...payload, role };
  } catch {
    return null;
  }
}

export async function verifyAdminSession(token, secret) {
  return Boolean(await readAdminSession(token, secret));
}
