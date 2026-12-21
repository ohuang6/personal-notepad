import "server-only";

import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { goals, type Goal } from "@/db/schema";
import { type GoalPatch, type GoalSummary } from "@/lib/goal-rules";

export async function listGoals(): Promise<GoalSummary[]> {
  const rows = await getDb().select().from(goals).where(isNull(goals.deletedAt)).orderBy(asc(goals.createdAt));
  return rows.map(toGoalSummary);
}

export async function createGoal(patch: GoalPatch): Promise<GoalSummary> {
  const [row] = await getDb()
    .insert(goals)
    .values({
      title: patch.title ?? "",
      content: patch.content ?? "",
      area: patch.area ?? null,
      status: patch.status ?? "active",
      targetDate: patch.targetDate ?? null,
      achievedAt: patch.status === "achieved" ? new Date() : null,
    })
    .returning();
  return toGoalSummary(row);
}

/**
 * Writes only the fields present. Achieving a goal stamps `achievedAt`;
 * moving it back to active or paused clears it, and archiving keeps it, so an
 * achieved goal tidied away still remembers when it was done.
 */
export async function updateGoal(id: string, patch: GoalPatch): Promise<GoalSummary | null> {
  const values: Partial<typeof goals.$inferInsert> = { ...patch, updatedAt: new Date() };

  if (patch.status === "achieved") {
    // Keep the first time it was achieved, without a read first.
    values.achievedAt = sql`coalesce(${goals.achievedAt}, now())` as unknown as Date;
  } else if (patch.status === "active" || patch.status === "paused") {
    values.achievedAt = null;
  }

  const [row] = await getDb().update(goals).set(values).where(liveGoalWhere(id)).returning();
  return row ? toGoalSummary(row) : null;
}

/** Edits only ever reach a goal that hasn't been deleted. */
export function liveGoalWhere(id: string) {
  return and(eq(goals.id, id), isNull(goals.deletedAt));
}

/** Restoring only ever reaches a goal that *has* been deleted. */
export function deletedGoalWhere(id: string) {
  return and(eq(goals.id, id), isNotNull(goals.deletedAt));
}

/**
 * Hides a goal. The row stays — it can be restored, and backups include it.
 * There is no hard delete.
 */
export async function softDeleteGoal(id: string): Promise<boolean> {
  const rows = await getDb()
    .update(goals)
    .set({ deletedAt: new Date() })
    .where(liveGoalWhere(id))
    .returning({ id: goals.id });
  return rows.length === 1;
}

export async function restoreGoal(id: string): Promise<GoalSummary | null> {
  const [row] = await getDb().update(goals).set({ deletedAt: null }).where(deletedGoalWhere(id)).returning();
  return row ? toGoalSummary(row) : null;
}

export function toGoalSummary(row: Goal): GoalSummary {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    area: row.area,
    status: row.status,
    targetDate: row.targetDate,
    achievedAt: row.achievedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
