import { redirect } from "next/navigation";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import DashboardClient from "./DashboardClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const context = await getCurrentBillingAdminContext();
  if (!context) redirect("/admin/login");
  return <DashboardClient />;
}
