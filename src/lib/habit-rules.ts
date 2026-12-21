/**
 * Habit arithmetic shared by the browser and the server: streaks, weekly
 * counts, completion rates and input checks. Pure, so it is tested directly.
 *
 * Days are local date keys (YYYY-MM-DD) computed in the browser, like journal
 * dates; weeks start on Sunday, like the rest of the app.
 */

import { shiftDateKey, startOfWeekKey } from "./format";

/** Habit colours — mid-saturation so the grid reads in both themes. */
export const HABIT_COLORS = ["#5f8a4b", "#3b7ea1", "#c8553d", "#8a5a9e", "#c08a2b", "#2f8f83", "#b5527a", "#6b6bd6"] as const;

export type HabitSummary = {
  id: string;
  title: string;
  cue: string | null;
  targetPerWeek: number;
  color: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Every day this habit was done, as local date keys. */
  days: string[];
};

/** Days in a row, ending today — or yesterday, so the streak survives until bedtime. */
export function dayStreak(done: Set<string>, today: string): number {
  let streak = 0;
  let day = done.has(today) ? today : shiftDateKey(today, -1);
  while (done.has(day)) {
    streak += 1;
    day = shiftDateKey(day, -1);
  }
  return streak;
}

export function bestDayStreak(done: Set<string>): number {
  const days = [...done].sort();
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of days) {
    run = previous && shiftDateKey(previous, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}

/** How many days of the week starting `weekStart` were done. */
export function weekCount(done: Set<string>, weekStart: string): number {
  let count = 0;
  for (let i = 0; i < 7; i++) if (done.has(shiftDateKey(weekStart, i))) count += 1;
  return count;
}

/**
 * Weeks in a row that met the target. This week counts once it's met; until
 * then it's still in play and doesn't break the streak.
 */
export function weekStreak(done: Set<string>, today: string, target: number): number {
  let week = startOfWeekKey(today);
  let streak = 0;
  if (weekCount(done, week) >= target) streak += 1;
  week = shiftDateKey(week, -7);
  while (weekCount(done, week) >= target) {
    streak += 1;
    week = shiftDateKey(week, -7);
  }
  return streak;
}

export function bestWeekStreak(done: Set<string>, today: string, target: number): number {
  const first = [...done].sort()[0];
  if (!first) return 0;
  let best = 0;
  let run = 0;
  for (let week = startOfWeekKey(first); week <= today; week = shiftDateKey(week, 7)) {
    run = weekCount(done, week) >= target ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** Daily habits keep a day streak; fewer-days-a-week habits a week streak, so rest days don't break it. */
export function streakOf(done: Set<string>, today: string, target: number) {
  return target >= 7
    ? { current: dayStreak(done, today), best: bestDayStreak(done), unit: "day" as const }
    : { current: weekStreak(done, today, target), best: bestWeekStreak(done, today, target), unit: "week" as const };
}

/**
 * Share of the target met over the last `days` days (capped at 1), counting
 * only from the day the habit was created — a new habit isn't failing.
 */
export function recentRate(done: Set<string>, today: string, created: string, target: number, days = 28): number {
  const start = [shiftDateKey(today, -(days - 1)), created].sort()[1];
  let span = 0;
  let hits = 0;
  for (let day = start; day <= today; day = shiftDateKey(day, 1)) {
    span += 1;
    if (done.has(day)) hits += 1;
  }
  if (span === 0) return 0;
  return Math.min(1, hits / ((span * target) / 7));
}

export const HABIT_LIMITS = { title: 120, cue: 160 } as const;

export type HabitPatch = {
  title?: string;
  cue?: string | null;
  targetPerWeek?: number;
  color?: string;
  archived?: boolean;
};

export function parseHabitPatch(body: unknown): HabitPatch | string {
  if (!body || typeof body !== "object") return "Expected a JSON object";
  const input = body as Record<string, unknown>;
  const patch: HabitPatch = {};

  if ("title" in input) {
    if (typeof input.title !== "string") return "title must be text";
    const title = input.title.replace(/\s+/g, " ").trim();
    if (title.length > HABIT_LIMITS.title) return "That name is too long";
    patch.title = title;
  }
  if ("cue" in input) {
    if (input.cue === null) patch.cue = null;
    else if (typeof input.cue === "string") {
      const cue = input.cue.replace(/\s+/g, " ").trim();
      if (cue.length > HABIT_LIMITS.cue) return "That cue is too long";
      patch.cue = cue || null;
    } else return "cue must be text or null";
  }
  if ("targetPerWeek" in input) {
    const target = input.targetPerWeek;
    if (typeof target !== "number" || !Number.isInteger(target) || target < 1 || target > 7) {
      return "targetPerWeek must be a whole number from 1 to 7";
    }
    patch.targetPerWeek = target;
  }
  if ("color" in input) {
    if (!HABIT_COLORS.includes(input.color as (typeof HABIT_COLORS)[number])) return "Unknown colour";
    patch.color = input.color as string;
  }
  if ("archived" in input) {
    if (typeof input.archived !== "boolean") return "archived must be true or false";
    patch.archived = input.archived;
  }
  return patch;
}

/** A check-in's day: a real date, and not more than a day ahead of the server (timezones). */
export function isCheckDate(value: unknown, serverToday: string): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return false;
  return value <= shiftDateKey(serverToday, 1) && value >= "2000-01-01";
}
