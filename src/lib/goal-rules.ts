/**
 * Everything about goals that the browser and the server both need. Imports
 * neither the database nor React, so it is testable on its own — the same
 * split as `work-rules.ts`.
 */

export const GOAL_STATUSES = ["active", "paused", "achieved", "archived"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export type GoalSummary = {
  id: string;
  title: string;
  content: string;
  area: string | null;
  status: GoalStatus;
  targetDate: string | null;
  achievedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Progress = { done: number; total: number; ratio: number };

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/;
/** A task line with words after the box — an empty "- [ ]" isn't a milestone yet. */
const MILESTONE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s*\S/;

/** The prompt new goals used to start with; on its own it says nothing. */
const OLD_PROMPT = /^why this matters to me:?$/i;

/**
 * Milestones are the goal's task lines; progress is how many are ticked. Lines
 * inside a fenced code block are text, not tasks, and don't count.
 */
export function goalProgress(content: string): Progress {
  let done = 0;
  let total = 0;
  let fenced = false;

  for (const line of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;

    const match = MILESTONE.exec(line);
    if (!match) continue;
    total += 1;
    if (match[1] !== " ") done += 1;
  }

  return { done, total, ratio: total === 0 ? 0 : done / total };
}

/** The next unticked milestone, markdown stripped — what to do next. */
export function nextMilestone(content: string): string | null {
  let fenced = false;
  for (const line of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s*(.*)$/.exec(line);
    if (match && match[1].trim()) return stripInline(match[1].trim());
  }
  return null;
}

/** The first prose line of the body — the "why", shown on the card. */
export function goalBlurb(content: string): string | null {
  let fenced = false;
  for (const line of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const trimmed = line.trim();
    if (!trimmed || TASK.test(line) || /^#{1,6}\s/.test(trimmed) || /^[-*_]{3,}$/.test(trimmed)) continue;
    if (/^!\[/.test(trimmed)) continue;
    const text = stripInline(trimmed.replace(/^(?:[-*+]|\d+[.)]|>)\s+/, ""));
    if (text && !OLD_PROMPT.test(text)) return text;
  }
  return null;
}

function stripInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|==|~~|\*|_|`)/g, "")
    .trim();
}

/**
 * Whole days from `today` to `target`, both local date keys. Negative once
 * the date has passed. Computed on date keys, not instants, so a goal due
 * "tomorrow" reads as 1 day whatever the hour.
 */
export function daysUntil(target: string, today: string): number {
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+target.slice(0, 4), +target.slice(5, 7) - 1, +target.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** "in 3 months", "tomorrow", "2 weeks ago" — rough on purpose; it's a horizon. */
export function horizonLabel(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";

  const span = Math.abs(days);
  let amount: number;
  let unit: string;
  if (span < 14) {
    amount = span;
    unit = "day";
  } else if (span < 60) {
    amount = Math.round(span / 7);
    unit = "week";
  } else if (span < 548) {
    amount = Math.round(span / 30.44);
    unit = "month";
  } else {
    amount = Math.round((span / 365.25) * 10) / 10;
    unit = "year";
  }
  const phrase = `${amount} ${unit}${amount === 1 ? "" : "s"}`;
  return days > 0 ? `in ${phrase}` : `${phrase} ago`;
}

export const GOAL_LIMITS = { title: 200, area: 40, content: 200_000 } as const;

export type GoalPatch = {
  title?: string;
  content?: string;
  area?: string | null;
  status?: GoalStatus;
  targetDate?: string | null;
};

/**
 * Checks a PATCH/POST body field by field. Returns the clean patch, or an error
 * message. Unknown fields are ignored rather than rejected.
 */
export function parseGoalPatch(body: unknown): GoalPatch | string {
  if (!body || typeof body !== "object") return "Expected a JSON object";
  const input = body as Record<string, unknown>;
  const patch: GoalPatch = {};

  if ("title" in input) {
    if (typeof input.title !== "string") return "title must be text";
    const title = input.title.replace(/\s+/g, " ").trim();
    if (title.length > GOAL_LIMITS.title) return "That title is too long";
    patch.title = title;
  }

  if ("content" in input) {
    if (typeof input.content !== "string") return "content must be text";
    if (input.content.length > GOAL_LIMITS.content) return "That's too much text for one goal";
    patch.content = input.content;
  }

  if ("area" in input) {
    if (input.area === null) patch.area = null;
    else if (typeof input.area === "string") {
      const area = input.area.replace(/\s+/g, " ").trim();
      if (area.length > GOAL_LIMITS.area) return "That area name is too long";
      patch.area = area || null;
    } else return "area must be text or null";
  }

  if ("status" in input) {
    if (!GOAL_STATUSES.includes(input.status as GoalStatus)) return "Unknown status";
    patch.status = input.status as GoalStatus;
  }

  if ("targetDate" in input) {
    if (input.targetDate === null || input.targetDate === "") patch.targetDate = null;
    else if (typeof input.targetDate === "string" && isDateKey(input.targetDate)) patch.targetDate = input.targetDate;
    else return "targetDate must be YYYY-MM-DD or null";
  }

  return patch;
}

function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Board order: soonest deadline first, undated after, then oldest first. */
export function compareGoals(a: GoalSummary, b: GoalSummary): number {
  if (a.targetDate && b.targetDate && a.targetDate !== b.targetDate) return a.targetDate < b.targetDate ? -1 : 1;
  if (a.targetDate && !b.targetDate) return -1;
  if (!a.targetDate && b.targetDate) return 1;
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}
