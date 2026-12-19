import "server-only";
import { NextResponse } from "next/server";

export function adminJson(data, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
