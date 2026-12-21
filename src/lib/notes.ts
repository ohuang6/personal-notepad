import "server-only";

import { and, desc, eq, inArray, isNotNull, isNull, ne, notInArray, sql, type SQL } from "drizzle-orm";

import { getDb } from "@/db";
import { folders, goals, noteRevisions, notes, SINGLETON_KINDS, type Note } from "@/db/schema";
import { type FolderSummary } from "@/lib/folder-tree";

export type NoteKind = "scratch" | "saved" | "daily";

/** Kinds with exactly one row, reached by the dashboard rather than the list. */
type SingletonKind = (typeof SINGLETON_KINDS)[number];

/**
 * Everything the sidebar lists — i.e. everything that isn't a singleton.
 *
 * Also the guard on every write that could strand or destroy a note: the
 * scratchpad must never be reachable by an id, because trashing it would leave
 * the dashboard to lazily create a fresh empty row and hide the writing behind
 * it. Exported so the route handlers share this exact predicate rather than
 * each rebuilding their own, and so the tests can assert it is really there.
 */
export const listable = notInArray(notes.kind, [...SINGLETON_KINDS]);

/**
 * A note as the client holds it — the whole text, not a preview.
 *
 * Every note is sent to the browser up front (the lot is tens of kilobytes), so
 * opening one is a lookup rather than a server round trip, and search runs over
 * everything without asking the server anything.
 */
export type NoteSummary = {
  id: string;
  kind: NoteKind;
  title: string | null;
  content: string;
  journalDate: string | null;
  folderId: string | null;
  /**
   * The live goal this note belongs to. Null when it has none — or when its
   * goal has been deleted, so the note falls back into the sidebar rather
   * than disappearing along with the goal.
   */
  goalId: string | null;
  goalTitle: string | null;
  pinnedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NoteDetail = {
  id: string;
  kind: NoteKind;
  title: string | null;
  content: string;
  journalDate: string | null;
  pinnedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Everything the sidebar draws — every listable note, and the folder tree.
 *
 * Sent as one batch: the Neon HTTP driver bills a round trip per statement,
 * and this runs on every page load.
 */
export async function listSidebar(): Promise<{ notes: NoteSummary[]; folders: FolderSummary[] }> {
  const db = getDb();
  const [rows, folderRows] = await db.batch([
    db
      .select({
        id: notes.id,
        kind: notes.kind,
        title: notes.title,
        content: notes.content,
        journalDate: notes.journalDate,
        folderId: notes.folderId,
        goalId: sql<string | null>`case when ${goals.deletedAt} is null then ${goals.id} end`,
        goalTitle: sql<string | null>`case when ${goals.deletedAt} is null then ${goals.title} end`,
        pinnedAt: notes.pinnedAt,
        deletedAt: notes.deletedAt,
        createdAt: notes.createdAt,
        updatedAt: notes.updatedAt,
      })
      .from(notes)
      .leftJoin(goals, eq(goals.id, notes.goalId))
      // Everything but the singletons; the sidebar splits these into sections.
      .where(listable)
      // Pinned first (nulls sort last), most recently pinned at the top of that
      // group; everything else falls back to most recently edited.
      .orderBy(
        sql`${notes.deletedAt} is not null`,
        sql`${notes.pinnedAt} is null`,
        desc(notes.pinnedAt),
        sql`${notes.journalDate} desc nulls last`,
        desc(notes.updatedAt),
      ),
    db.select({ id: folders.id, name: folders.name, parentId: folders.parentId }).from(folders),
  ]);

  return {
    notes: rows.map((row) => ({
      ...row,
      pinnedAt: row.pinnedAt?.toISOString() ?? null,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    folders: folderRows,
  };
}

/**
 * The scratchpad is created lazily on first visit so a fresh database needs no
 * seeding. The partial unique index on `kind` makes the insert race-safe.
 */
async function getSingletonNote(kind: SingletonKind): Promise<NoteDetail> {
  const [existing] = await getDb().select().from(notes).where(eq(notes.kind, kind)).limit(1);
  if (existing) return toDetail(existing);

  const [created] = await getDb()
    .insert(notes)
    .values({ kind, content: "" })
    .onConflictDoNothing()
    .returning();

  // No row back means another request won the insert race — read theirs.
  return created ? toDetail(created) : getSingletonNote(kind);
}

export function getScratchNote(): Promise<NoteDetail> {
  return getSingletonNote("scratch");
}

/*
 * The `where` clause of every destructive path, in one place.
 *
 * These are the reason a stray query can't cost you a note, so they are built
 * here rather than inline at the call site: each one is a single expression a
 * test can render to SQL and check, and there is no second copy to drift.
 */

/** Renaming, pinning, moving, trashing — anything but editing the text. */
export function structuralUpdateWhere(id: string) {
  return and(eq(notes.id, id), listable);
}

/**
 * Filing a note into a folder. Only saved notes: journal entries are filed by
 * their date, in a section of their own, and never sit in a folder.
 */
export function fileIntoFolderWhere(id: string) {
  // Nor a goal's note: it lives on its goal, and a folder would hide it twice.
  return and(structuralUpdateWhere(id), eq(notes.kind, "saved"), isNull(notes.goalId));
}

/** Trashing a note. Refuses a row that is already in the trash, and singletons. */
export function softDeleteWhere(id: string) {
  return and(eq(notes.id, id), listable, isNull(notes.deletedAt));
}

/**
 * Destroying a note for good.
 *
 * `isNotNull(deletedAt)` is the load-bearing part: permanent removal is only
 * ever reachable for a row that is *already* in the trash, so a single stray
 * DELETE against a live note can do nothing at all. It is not a convenience —
 * it is the whole guarantee, and `notes-guards.test.ts` fails if it goes.
 */
export function purgeWhere(id: string) {
  return and(eq(notes.id, id), listable, isNotNull(notes.deletedAt));
}

/** The sidebar's view of a row. Used by the create endpoints so a new note can
 *  be shown without re-listing everything. */
export function toSummary(row: Note): NoteSummary {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    journalDate: row.journalDate,
    folderId: row.folderId,
    goalId: row.goalId,
    goalTitle: null,
    pinnedAt: row.pinnedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDetail(row: Note): NoteDetail {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    journalDate: row.journalDate,
    pinnedAt: row.pinnedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/* ---------- history and conflicts ---------- */

/** How long a note must sit untouched before the next edit counts as a new session. */
export const SESSION_GAP = "10 minutes";
/** A long session still gets a checkpoint this often. */
export const CHECKPOINT_EVERY = "30 minutes";
/** A save that leaves less than this share of the text snapshots the old text at once. */
export const SHRINK_RATIO = 0.6;

/**
 * The save only lands on the version the writer was looking at. Compared to
 * the millisecond, since that's all the browser ever sees of a timestamp.
 * `null` base (an older client) or `force` (the writer chose to overwrite,
 * and the other version is kept in history first) skip the check.
 */
export function baseVersionWhere(id: string, base: string | null, force: boolean): SQL {
  const guard = and(eq(notes.id, id));
  if (force || base === null) return guard!;
  return and(guard, sql`date_trunc('milliseconds', ${notes.updatedAt}) = ${base}::timestamptz`)!;
}

/**
 * When the text about to be replaced should be kept: a new session, a long
 * session's checkpoint, a big shrink, or a forced overwrite. Never an empty
 * note, and never a save that changes nothing.
 */
export function snapshotDueWhere(id: string, content: string, force: boolean): SQL {
  return and(
    ne(notes.content, ""),
    ne(notes.content, content),
    force
      ? sql`true`
      : sql`(${notes.updatedAt} < now() - ${SESSION_GAP}::interval
          or ${content.length}::int < length(${notes.content}) * ${SHRINK_RATIO}::numeric
          or not exists (
            select 1 from ${noteRevisions}
            where ${noteRevisions.noteId} = ${id}
              and ${noteRevisions.createdAt} > now() - ${CHECKPOINT_EVERY}::interval
          ))`,
  )!;
}

/**
 * The history rows old enough to thin, for one note: everything is kept for
 * 14 days; after that the newest per day, and after 180 days the newest per
 * week. Only ever this note's rows, only ever older than 14 days.
 */
export function thinRevisionsWhere(noteId: string): SQL {
  return and(
    eq(noteRevisions.noteId, noteId),
    sql`${noteRevisions.createdAt} < now() - interval '14 days'`,
    inArray(
      noteRevisions.id,
      sql`(select id from (
        select id, row_number() over (
          partition by case
            when created_at > now() - interval '180 days' then date_trunc('day', created_at)
            else date_trunc('week', created_at)
          end
          order by created_at desc
        ) as keep_rank
        from note_revisions
        where note_id = ${noteId} and created_at < now() - interval '14 days'
      ) ranked where keep_rank > 1)`,
    ),
  )!;
}

export type SaveResult =
  | { ok: true; updatedAt: string }
  | { ok: false; status: 404 }
  | { ok: false; status: 409; content: string; updatedAt: string };

/**
 * Saves a note's text, keeping history and refusing to overwrite a version
 * the writer never saw. One round trip: snapshot (if due), update, thin.
 */
export async function saveNoteContent(
  id: string,
  content: string,
  { base, force }: { base: string | null; force: boolean },
): Promise<SaveResult> {
  const db = getDb();
  const guard = baseVersionWhere(id, base, force);
  const reason = force
    ? sql`'conflict'`
    : sql`case when ${content.length}::int < length(${notes.content}) * ${SHRINK_RATIO}::numeric then 'shrink' else 'session' end`;

  const [, updated] = await db.batch([
    db.insert(noteRevisions).select(
      db
        .select({
          id: sql`gen_random_uuid()`.as("id"),
          noteId: notes.id,
          content: notes.content,
          reason: reason.as("reason"),
          createdAt: sql`now()`.as("created_at"),
        })
        .from(notes)
        .where(and(guard, snapshotDueWhere(id, content, force))),
    ),
    db
      .update(notes)
      .set({ content, updatedAt: new Date() })
      .where(guard)
      .returning({ updatedAt: notes.updatedAt }),
    db.delete(noteRevisions).where(thinRevisionsWhere(id)),
  ]);

  if (updated[0]) return { ok: true, updatedAt: updated[0].updatedAt.toISOString() };

  const [current] = await db
    .select({ content: notes.content, updatedAt: notes.updatedAt })
    .from(notes)
    .where(eq(notes.id, id));
  if (!current) return { ok: false, status: 404 };
  return { ok: false, status: 409, content: current.content, updatedAt: current.updatedAt.toISOString() };
}

/** Keeps a version that would otherwise be dropped — a discarded draft, or the text before a restore. */
export async function keepRevision(noteId: string, content: string, reason: "draft" | "conflict" | "restore") {
  if (!content.trim()) return false;
  const rows = await getDb()
    .insert(noteRevisions)
    .values({ noteId, content, reason })
    .returning({ id: noteRevisions.id })
    .catch(() => []);
  return rows.length === 1;
}

export async function listRevisions(noteId: string) {
  return getDb()
    .select({
      id: noteRevisions.id,
      reason: noteRevisions.reason,
      createdAt: noteRevisions.createdAt,
      length: sql<number>`length(${noteRevisions.content})`,
      preview: sql<string>`left(${noteRevisions.content}, 160)`,
    })
    .from(noteRevisions)
    .where(eq(noteRevisions.noteId, noteId))
    .orderBy(desc(noteRevisions.createdAt))
    .limit(200);
}

export async function getRevision(noteId: string, revisionId: string) {
  const [row] = await getDb()
    .select({ id: noteRevisions.id, content: noteRevisions.content, createdAt: noteRevisions.createdAt })
    .from(noteRevisions)
    .where(and(eq(noteRevisions.noteId, noteId), eq(noteRevisions.id, revisionId)));
  return row ?? null;
}
