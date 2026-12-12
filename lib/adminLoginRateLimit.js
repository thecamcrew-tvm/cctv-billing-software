import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { Timestamp } from "firebase-admin/firestore";
import { getBillingDb } from "@/lib/firebaseAdminBilling";

const WINDOW_MS = 15 * 60 * 1000;
const COLLECTION = "camCrewAdminLoginRateLimits";

function trustedIp(request) {
  if (process.env.VERCEL === "1") {
    const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (isIP(ip || "") === 6) return new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    if (isIP(ip || "") === 4) return ip;
  } else if (process.env.NODE_ENV === "development") {
    return "127.0.0.1";
  }
  throw new Error("Trusted login connection metadata unavailable.");
}

export async function reserveLoginAttempt(request, email, secret) {
  const ip = trustedIp(request);
  const db = getBillingDb();
  const token = randomUUID();
  const bucket = (key) => db.collection(COLLECTION).doc(createHmac("sha256", secret).update(key).digest("hex"));
  const refs = [bucket(`network:${ip}`), bucket(`account:${ip}:${email}`)];
  const limits = [20, 5];

  const retryAfter = await db.runTransaction(async (transaction) => {
    const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
    const now = Date.now();
    const attempts = snapshots.map((snapshot) => (snapshot.data()?.attempts || [])
      .filter((entry) => entry.time > now - WINDOW_MS && entry.time <= now)
      .sort((a, b) => a.time - b.time));
    const wait = Math.max(0, ...attempts.map((entries, index) => entries.length >= limits[index]
      ? Math.ceil((entries[0].time + WINDOW_MS - now) / 1000)
      : 0));
    if (wait > 0) return wait;

    refs.forEach((ref, index) => transaction.set(ref, {
      attempts: [...attempts[index], { token, time: now }],
      expiresAt: Timestamp.fromMillis(now + WINDOW_MS),
    }));
    return 0;
  });

  return { db, refs, token, retryAfter };
}

export async function releaseSuccessfulLogin({ db, refs, token }) {
  await db.runTransaction(async (transaction) => {
    const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
    refs.forEach((ref, index) => {
      if (!snapshots[index].exists) return;
      const remaining = snapshots[index].data().attempts.filter((entry) => entry.token !== token);
      if (remaining.length) transaction.update(ref, { attempts: remaining });
      else transaction.delete(ref);
    });
  });
}

