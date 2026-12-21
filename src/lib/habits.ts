import "server-only";

import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { habitChecks, habits, type Habit } from "@/db/schema";
import { type HabitPatch, type HabitSummary } from "@/lib/habit-rules";

/** Every live habit with the days it was done — one round trip for both. */
export async function listHabits(): Promise<HabitSummary[]> {
  const db = getDb();
  const [rows, checks] = await db.batch([
    db.select().from(habits).where(isNull(habits.deletedAt)).orderBy(asc(habits.createdAt)),
    db
      .select({ habitId: habitChecks.habitId, localDate: habitChecks.localDate })
      .from(habitChecks)
      .where(eq(habitChecks.done, true))
      .orderBy(asc(habitChecks.localDate)),
  ]);
  const days = new Map<string, string[]>();
  for (const check of checks) days.set(check.habitId, [...(days.get(check.habitId) ?? []), check.localDate]);
  return rows.map((row) => toHabitSummary(row, days.get(row.id) ?? []));
}

/** Edits only ever reach a habit that hasn't been deleted. */
export function liveHabitWhere(id: string) {
  return and(eq(habits.id, id), isNull(habits.deletedAt));
}

export async function createHabit(patch: HabitPatch): Promise<HabitSummary> {
  const [row] = await getDb()
    .insert(habits)
    .values({
      title: patch.title ?? "",
      cue: patch.cue ?? null,
      targetPerWeek: patch.targetPerWeek ?? 7,
      ...(patch.color ? { color: patch.color } : {}),
    })
    .returning();
  return toHabitSummary(row, []);
}

export async function updateHabit(id: string, patch: HabitPatch): Promise<boolean> {
  const { archived, ...fields } = patch;
  const values: Partial<typeof habits.$inferInsert> = { ...fields, updatedAt: new Date() };
  if (archived !== undefined) values.archivedAt = archived ? new Date() : null;
  const rows = await getDb().update(habits).set(values).where(liveHabitWhere(id)).returning({ id: habits.id });
  return rows.length === 1;
}

/** Hides a habit; its row and every check-in stay, and go into backups. */
export async function softDeleteHabit(id: string): Promise<boolean> {
  const rows = await getDb()
    .update(habits)
    .set({ deletedAt: new Date() })
    .where(liveHabitWhere(id))
    .returning({ id: habits.id });
  return rows.length === 1;
}

export async function restoreHabit(id: string): Promise<boolean> {
  const rows = await getDb()
    .update(habits)
    .set({ deletedAt: null })
    .where(eq(habits.id, id))
    .returning({ id: habits.id });
  return rows.length === 1;
}

/**
 * Ticks or unticks a day. An upsert on (habit, day): unticking sets `done`
 * false rather than deleting, so there is no destructive path here.
 */
export async function setCheck(habitId: string, localDate: string, done: boolean): Promise<boolean> {
  const db = getDb();
  const [live] = await db.select({ id: habits.id }).from(habits).where(liveHabitWhere(habitId)).limit(1);
  if (!live) return false;
  await db
    .insert(habitChecks)
    .values({ habitId, localDate, done })
    .onConflictDoUpdate({
      target: [habitChecks.habitId, habitChecks.localDate],
      set: { done, updatedAt: sql`now()` },
    });
  return true;
}

function toHabitSummary(row: Habit, days: string[]): HabitSummary {
  return {
    id: row.id,
    title: row.title,
    cue: row.cue,
    targetPerWeek: row.targetPerWeek,
    color: row.color,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    days,
  };
}
