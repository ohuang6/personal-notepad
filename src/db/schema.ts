import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Relative, not "@/": drizzle-kit loads this file without the app's path aliases.
import { GOAL_STATUSES } from "../lib/goal-rules";

/**
 * One table for every kind of note.
 *
 * `scratch` is a singleton: exactly one row, enforced by the partial unique
 * index below, reached by the dashboard rather than through the sidebar list.
 * `saved` and `daily` rows are the ones the sidebar lists.
 */
export const SINGLETON_KINDS = ["scratch"] as const;

/**
 * Folders for saved notes, nestable to any depth.
 *
 * A folder holds no writing — it is a name and a place in the tree — so it can
 * be deleted outright. Deleting one never deletes what's in it: the route
 * moves its notes and subfolders up to its parent first, and the foreign keys
 * below fall back to `set null` (the top level) as a backstop, so even a raw
 * `DELETE FROM folders` can only ever unfile a note.
 */
export const folders = pgTable(
  "folders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Null for a top-level folder. */
    parentId: uuid("parent_id").references((): AnyPgColumn => folders.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("folders_parent").on(table.parentId)],
);

export type Folder = typeof folders.$inferSelect;

export const notes = pgTable(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["scratch", "saved", "daily"] })
      .notNull()
      .default("saved"),
    content: text("content").notNull().default(""),
    /** An explicit name. Null means the title is still derived from the first line. */
    title: text("title"),
    /**
     * The calendar day a journal entry belongs to, as the writer's local date
     * rather than a timestamp — an entry written at 11pm belongs to that day,
     * not to whatever day it was in UTC.
     *
     * Also set on a `saved` note with a `goal_id`: that makes it an entry in
     * the goal's own journal, of which a day can have several.
     */
    journalDate: date("journal_date", { mode: "string" }),
    /** Null means unpinned. Storing the moment rather than a flag lets pinned notes keep their own order. */
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    /**
     * Soft delete. Deleting a note sets this rather than removing the row, so a
     * mistaken delete — by a misclick or by a stray query — is recoverable.
     * Permanent removal is only permitted on rows that already have it set.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /**
     * The folder a saved note is filed in; null means the top level. Journal
     * entries are filed by date instead and leave this null.
     */
    folderId: uuid("folder_id").references(() => folders.id, { onDelete: "set null" }),
    /**
     * The goal this note is attached to — research, findings, links. Such a
     * note lives on the goal rather than in the sidebar, and never in a folder.
     * Goals are only ever soft-deleted, so `set null` is a backstop: at worst
     * a note comes unattached and shows up in the sidebar, never lost.
     */
    goalId: uuid("goal_id").references((): AnyPgColumn => goals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("notes_goal").on(table.goalId),
    uniqueIndex("notes_one_scratch")
      .on(table.kind)
      .where(sql`${table.kind} = 'scratch'`),
    index("notes_saved_updated_at").on(table.kind, table.updatedAt.desc()),
    uniqueIndex("notes_one_per_day")
      .on(table.journalDate)
      .where(sql`${table.kind} = 'daily'`),
  ],
);

export type Note = typeof notes.$inferSelect;

/**
 * One row per block of work.
 *
 * The week's total is a SUM over these rather than a counter that gets reset:
 * nothing has to happen at midnight on Sunday for the number to be right, the
 * window simply moves. A reset that never runs can't lose a week, and every
 * past week stays queryable.
 */
export const workSessions = pgTable(
  "work_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /**
     * The day this block counts toward, as the writer's local date. The week
     * runs from local midnight on Sunday; the server is in UTC and would file
     * an evening session under the following day — and every so often under
     * the following *week*.
     */
    localDate: date("local_date", { mode: "string" }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** Null while the stopwatch is still running. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /**
     * The length of the block, in seconds; 0 while it is still running.
     *
     * Redundant with `ended_at - started_at`, and deliberately kept equal to
     * it, so that totalling a week is an integer sum rather than interval
     * arithmetic over a few hundred rows.
     */
    durationSeconds: integer("duration_seconds").notNull().default(0),
    /** `manual` rows were typed in after the fact; their clock times mean nothing. */
    source: text("source", { enum: ["timer", "manual"] }).notNull().default("timer"),
    /** Set when the cap closed this session rather than the writer. */
    autoStopped: boolean("auto_stopped").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("work_sessions_local_date").on(table.localDate),
    /*
     * At most one stopwatch running at a time — the same partial-index trick as
     * the singleton notes above, over a predicate that is constantly true
     * within the rows it indexes. Two tabs both pressing Start is then a
     * conflict the database settles, rather than two clocks racing.
     */
    uniqueIndex("work_sessions_one_running")
      .on(sql`(${table.endedAt} is null)`)
      .where(sql`${table.endedAt} is null`),
  ],
);

export type WorkSession = typeof workSessions.$inferSelect;

/**
 * Pasted and dropped images, kept in the database beside the notes.
 *
 * A note refers to one as `![alt](/api/images/<id>)`, so the image sits behind
 * the same password as the writing, comes along in `npm run backup`, and needs
 * no second storage service. Images are shrunk in the browser before upload,
 * so a row is typically a few hundred KB.
 *
 * There is deliberately no way to delete one: removing an image from a note's
 * text must never be able to destroy the file, and an orphaned image costs a
 * little storage, which is the cheaper mistake.
 */
export const images = pgTable("images", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** image/webp, image/jpeg, image/png or image/gif — checked on upload. */
  mime: text("mime").notNull(),
  /** The file itself, base64-encoded: plain text survives every JSON export intact. */
  data: text("data").notNull(),
  bytes: integer("bytes").notNull(),
  width: integer("width"),
  height: integer("height"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Image = typeof images.$inferSelect;

/**
 * Long-term goals, on their own page at /goals.
 *
 * A goal is a name plus a markdown body, like a note — its milestones are just
 * `- [ ]` task lines in that body, and its progress is read out of them
 * (`goalProgress` in `lib/goals.ts`), so there's no second list to keep in step
 * and the text stays portable.
 *
 * Deleting is soft (`deleted_at`), so it can be undone and is never a loss.
 */
export const goals = pgTable(
  "goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull().default(""),
    /** Why it matters, how to get there, and the milestones as task lines. */
    content: text("content").notNull().default(""),
    /** A free-form life area — Health, Career, Craft. Null when unfiled. */
    area: text("area"),
    status: text("status", { enum: GOAL_STATUSES }).notNull().default("active"),
    /** The day it should be done by, as the writer's local date. */
    targetDate: date("target_date", { mode: "string" }),
    /** Set when the status first becomes `achieved`; cleared if it's reopened. */
    achievedAt: timestamp("achieved_at", { withTimezone: true }),
    /**
     * Soft delete, as for notes: deleting a goal sets this and hides it, and
     * the row stays — it can be undone, and it still goes into every backup.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("goals_status").on(table.status)],
);

export type Goal = typeof goals.$inferSelect;

/**
 * Habits: a behaviour and its cue ("Read 15 minutes" / "every night before
 * bed"), aiming for some number of days a week. Soft-deleted like goals.
 */
export const habits = pgTable("habits", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull().default(""),
  /** When and where — the implementation intention. */
  cue: text("cue"),
  /** Days a week to aim for, 1–7. */
  targetPerWeek: integer("target_per_week").notNull().default(7),
  /** One of HABIT_COLORS in lib/habit-rules.ts. */
  color: text("color").notNull().default("#5f8a4b"),
  /** Archived habits stop asking to be checked but keep their history on show. */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Habit = typeof habits.$inferSelect;

/**
 * One row per habit per day it was touched. Unchecking sets `done` false
 * rather than deleting the row, so there is no delete path here at all.
 */
export const habitChecks = pgTable(
  "habit_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    habitId: uuid("habit_id")
      .notNull()
      .references(() => habits.id),
    /** The writer's local day, computed in the browser like journal dates. */
    localDate: date("local_date", { mode: "string" }).notNull(),
    done: boolean("done").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("habit_checks_one_per_day").on(table.habitId, table.localDate)],
);

export type HabitCheck = typeof habitChecks.$inferSelect;

/**
 * Past versions of a note's text, so an emptied or overwritten note can be
 * brought back. Written by the save path itself (`saveNoteContent` in
 * lib/notes.ts), and only for the note being saved:
 *
 * - once per editing session — the text as it was *before* the session began,
 *   when the note had sat untouched for 10 minutes, and every 30 minutes
 *   through a long session;
 * - at once when a save shrinks the text a lot (select-all + delete);
 * - whenever a conflict or a stale draft would otherwise discard a version.
 *
 * Whole copies rather than diffs: a broken link in a diff chain loses every
 * version after it, and at a few KB a note Postgres's own compression makes
 * copies cheap. Old history is thinned (`thinRevisionsWhere`), never recent.
 *
 * `on delete cascade` only fires when a note is purged from the trash for
 * good — the one place its history should go with it.
 */
export const noteRevisions = pgTable(
  "note_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    noteId: uuid("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    /** session · shrink · conflict · draft · restore */
    reason: text("reason").notNull().default("session"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("note_revisions_note_created").on(table.noteId, table.createdAt.desc())],
);

export type NoteRevision = typeof noteRevisions.$inferSelect;
