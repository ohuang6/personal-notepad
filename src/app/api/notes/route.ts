import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { goals, notes } from "@/db/schema";
import { isMissingFolder, isUuid } from "@/lib/validate";
import { listSidebar, toSummary } from "@/lib/notes";

export async function GET() {
  return NextResponse.json(await listSidebar());
}

/** Creates a saved note, optionally inside a folder or attached to a goal. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const content = typeof body?.content === "string" ? body.content : "";

  const folderId = body?.folderId ?? null;
  if (folderId !== null && !isUuid(folderId)) {
    return NextResponse.json({ error: "folderId must be a folder id or null" }, { status: 400 });
  }

  const goalId = body?.goalId ?? null;
  if (goalId !== null && !isUuid(goalId)) {
    return NextResponse.json({ error: "goalId must be a goal id or null" }, { status: 400 });
  }
  if (goalId !== null && folderId !== null) {
    return NextResponse.json({ error: "A goal's note can't also go in a folder" }, { status: 400 });
  }

  const db = getDb();
  let goalTitle: string | null = null;
  if (goalId !== null) {
    const [goal] = await db
      .select({ title: goals.title })
      .from(goals)
      .where(and(eq(goals.id, goalId), isNull(goals.deletedAt)));
    if (!goal) return NextResponse.json({ error: "That goal doesn't exist" }, { status: 404 });
    goalTitle = goal.title;
  }

  const [created] = await db
    .insert(notes)
    .values({ kind: "saved", content, folderId, goalId })
    .returning()
    .catch((error: unknown) => {
      if (isMissingFolder(error)) return [];
      throw error;
    });

  if (!created) return NextResponse.json({ error: "That folder doesn't exist" }, { status: 404 });

  // The whole summary, not just the id: the sidebar can then show the new note
  // immediately instead of re-fetching the entire list to learn about it.
  return NextResponse.json({ id: created.id, note: { ...toSummary(created), goalTitle } }, { status: 201 });
}
