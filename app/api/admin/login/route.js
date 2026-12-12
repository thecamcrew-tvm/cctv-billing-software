import { createHash, timingSafeEqual } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE, ADMIN_SESSION_SECONDS, createAdminSession } from "@/lib/adminSession";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { verifySubAdminPassword } from "@/lib/subAdminPasswords";
import { writeAdminAuditLog } from "@/lib/adminAudit";

import { releaseSuccessfulLogin, reserveLoginAttempt } from "@/lib/adminLoginRateLimit";

export const runtime = "nodejs";

const DUMMY_PASSWORD_HASH = `${"0".repeat(32)}:${"0".repeat(128)}`;

function equalConstantTime(a, b) {
  const left = createHash("sha256").update(String(a)).digest();
  const right = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(left, right);
}

function sessionResponse(identity, token) {
  const response = NextResponse.json({ success: true, role: identity.role }, {
    headers: { "Cache-Control": "no-store" },
  });
  response.cookies.set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ADMIN_SESSION_SECONDS,
  });
  return response;
}

export async function POST(request) {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const sessionSecret = process.env.ADMIN_SESSION_SECRET;
  if (!adminEmail || !adminPassword || adminPassword.length < 12 || adminEmail === "admin@example.com" ||
      !sessionSecret || sessionSecret.length < 32) {
    return NextResponse.json({ error: "Admin login is not configured. Check environment variables." }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }

  let data;
  try { data = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid login request." }, { status: 400 }); }

  const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  const password = typeof data?.password === "string" ? data.password : "";
  if (!email || email.length > 254 || !password || password.length > 1024) {
    return NextResponse.json({ error: "Enter your email and password." }, { status: 400 });
  }

  let attempt;
  try {
    attempt = await reserveLoginAttempt(request, email, sessionSecret);
  } catch {
    return NextResponse.json({ error: "Unable to sign in right now. Please try again." }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }

  if (attempt.retryAfter) {
    return NextResponse.json({ error: "Too many sign-in attempts. Please try again later." }, {
      status: 429,
      headers: { "Cache-Control": "no-store", "Retry-After": String(attempt.retryAfter) },
    });
  }

  let identity = null;
  const isSuperAdminEmail = equalConstantTime(email, adminEmail);
  if (isSuperAdminEmail) {
    await verifySubAdminPassword(password, DUMMY_PASSWORD_HASH);
    if (equalConstantTime(password, adminPassword)) {
      identity = { role: "superadmin", id: "super-admin", email: adminEmail, name: "Super Admin", sessionVersion: 0 };
    }
  } else {
    try {
      const snapshot = await getBillingDb().collection("camCrewSubAdmins").where("email", "==", email).limit(1).get();
      const doc = snapshot.docs[0];
      const account = doc?.data();
      const passwordMatches = await verifySubAdminPassword(password, account?.passwordHash || DUMMY_PASSWORD_HASH);
      if (account?.isActive === true && passwordMatches) {
          identity = {
            role: "admin",
            id: doc.id,
            email: String(account.email || email),
            name: String(account.name || "Sub-Admin"),
            sessionVersion: Number.isInteger(account.sessionVersion) ? account.sessionVersion : 0,
          };
      }
    } catch (error) {
      console.error("Sub-Admin login lookup failed:", error?.code, error?.message);
      return NextResponse.json({ error: "Unable to sign in right now. Please try again." }, {
        status: 503, headers: { "Cache-Control": "no-store" },
      });
    }
  }

  if (!identity) {
    return NextResponse.json({ error: "Invalid email or password, or this account is inactive." }, {
      status: 401, headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const token = await createAdminSession(sessionSecret, identity);
    if (identity.role === "admin") {
      await getBillingDb().collection("camCrewSubAdmins").doc(identity.id)
        .update({ lastLoginAt: FieldValue.serverTimestamp() })
        .catch(() => console.error("Could not record successful admin login time."));
    }
    await releaseSuccessfulLogin(attempt).catch(() => {
      console.error("Could not release successful admin login reservation.");
    });
    await writeAdminAuditLog(identity, { action: "login.success", module: "authentication", details: "Signed in successfully." });
    return sessionResponse(identity, token);
  } catch (error) {
    console.error("Admin session creation failed:", error?.message);
    return NextResponse.json({ error: "Unable to create a secure session." }, { status: 503 });
  }
}
