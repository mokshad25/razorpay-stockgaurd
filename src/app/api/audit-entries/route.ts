import { NextResponse } from "next/server";
import { getAllEntries, seedIfEmpty } from "@/lib/audit";

export async function GET() {
  seedIfEmpty();
  return NextResponse.json({ entries: getAllEntries() });
}
