import { POST as submitClientRequest } from "../client-requests/route.jsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  return submitClientRequest(request);
}
