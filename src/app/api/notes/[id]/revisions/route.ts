import { NextResponse } from "next/server";

import { keepRevision, listRevisions } from "@/lib/notes";
import { isUuid } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

/** A note's history, newest first: when, why, how long, and a preview. */
export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const rows = await listRevisions(id);
  return NextResponse.json({
    revisions: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
  });
}

/**
 * Keeps a version the editor is about to let go of — a draft the writer chose
 * not to use, the side of a conflict they didn't keep, or the text replaced by
 * a restore. Insert only.
 */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const reason = body?.reason;
  if (typeof body?.content !== "string" || !["draft", "conflict", "restore"].includes(reason)) {
    return NextResponse.json({ error: "Expected { content, reason }" }, { status: 400 });
  }
  const kept = await keepRevision(id, body.content, reason);
  return NextResponse.json({ kept }, { status: kept ? 201 : 200 });
}
