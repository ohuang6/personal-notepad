import { asc, desc } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/db";
import { folders, goals, habitChecks, habits, images, notes, workSessions } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * Every note, folder, goal and recorded hour, every column, including the notes in the
 * trash — a complete copy of the database that can be read without this app and
 * restored into a new one. Downloaded rather than rendered, so it works from any
 * device, which is the point: a backup you can only take at your desk is one you
 * will not take.
 */
export async function GET() {
  const db = getDb();

  const [rows, folderRows, imageRows, sessions, goalRows, habitRows, checkRows] = await db.batch([
    db.select().from(notes).orderBy(desc(notes.createdAt)),
    db.select().from(folders).orderBy(asc(folders.createdAt)),
    // Without the pictures themselves: Vercel caps a response at 4.5 MB, which
    // a handful of photos would pass. `npm run backup` copies the files.
    db
      .select({
        id: images.id,
        mime: images.mime,
        bytes: images.bytes,
        width: images.width,
        height: images.height,
        createdAt: images.createdAt,
      })
      .from(images)
      .orderBy(asc(images.createdAt)),
    db.select().from(workSessions).orderBy(asc(workSessions.localDate), asc(workSessions.startedAt)),
    db.select().from(goals).orderBy(asc(goals.createdAt)),
    db.select().from(habits).orderBy(asc(habits.createdAt)),
    db.select().from(habitChecks).orderBy(asc(habitChecks.localDate)),
  ]);

  const payload = {
    exportedAt: new Date().toISOString(),
    // 2 added work_sessions; 3 added folders; 4 added images; 5 added goals;
    // 6 added habits and habitChecks; 7 added notes.goalId.
    // The same format as `npm run backup`, except that images here are
    // listed, not included — the in-app backup fetches them one by one.
    format: 7,
    count: rows.length,
    notes: rows,
    folders: folderRows,
    images: imageRows,
    imagesIncluded: false,
    workSessions: sessions,
    goals: goalRows,
    habits: habitRows,
    habitChecks: checkRows,
  };

  const stamp = new Date().toISOString().slice(0, 10);

  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="notepad-${stamp}.json"`,
      // A backup must never be served from a cache.
      "cache-control": "no-store",
    },
  });
}
