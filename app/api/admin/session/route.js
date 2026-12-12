import { NextResponse } from "next/server";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const context = await getCurrentBillingAdminContext();
  if (!context) return NextResponse.json({ error: "Login required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({
    admin: {
      id: context.id,
      name: context.name,
      email: context.email,
      role: context.role,
      permissions: context.permissions,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
