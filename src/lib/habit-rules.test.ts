import { describe, expect, it } from "vitest";

import {
  bestDayStreak,
  bestWeekStreak,
  dayStreak,
  isCheckDate,
  parseHabitPatch,
  recentRate,
  streakOf,
  weekCount,
  weekStreak,
} from "./habit-rules";

// 2026-12-20 is a Sunday; 2026-12-21 a Monday.
const set = (...days: string[]) => new Set(days);

describe("day streaks", () => {
  it("counts back from today", () => {
    expect(dayStreak(set("2026-12-19", "2026-12-20", "2026-12-21"), "2026-12-21")).toBe(3);
  });
  it("survives until the day is over", () => {
    expect(dayStreak(set("2026-12-19", "2026-12-20"), "2026-12-21")).toBe(2);
  });
  it("breaks on a missed day", () => {
    expect(dayStreak(set("2026-12-18"), "2026-12-21")).toBe(0);
  });
  it("finds the best run, across a month end", () => {
    expect(bestDayStreak(set("2026-11-29", "2026-11-30", "2026-12-01", "2026-12-05"))).toBe(3);
  });
});

describe("weeks", () => {
  it("counts the days done in a Sunday-start week", () => {
    expect(weekCount(set("2026-12-20", "2026-12-21", "2026-12-27"), "2026-12-20")).toBe(2);
  });

  it("keeps a 3x/week streak through rest days, and an unmet current week doesn't break it", () => {
    const done = set(
      "2026-12-06", "2026-12-08", "2026-12-10", // week of Dec 6: 3
      "2026-12-13", "2026-12-15", "2026-12-17", // week of Dec 13: 3
      "2026-12-21", // this week: 1 so far
    );
    expect(weekStreak(done, "2026-12-21", 3)).toBe(2);
    expect(bestWeekStreak(done, "2026-12-21", 3)).toBe(2);
  });

  it("uses day streaks for daily habits and week streaks otherwise", () => {
    expect(streakOf(set("2026-12-21"), "2026-12-21", 7).unit).toBe("day");
    expect(streakOf(set("2026-12-21"), "2026-12-21", 4).unit).toBe("week");
  });
});

describe("recentRate", () => {
  it("measures against the weekly target, from creation", () => {
    // Created 7 days ago, target 7/week, 7 days done.
    const done = set("2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21");
    expect(recentRate(done, "2026-12-21", "2026-12-15", 7)).toBe(1);
    // Same days but a 3x/week target is still capped at 100%.
    expect(recentRate(done, "2026-12-21", "2026-12-15", 3)).toBe(1);
    expect(recentRate(set(), "2026-12-21", "2026-12-21", 7)).toBe(0);
    // 3x/week target, 6 of the last 14 days done: on target.
    const gym = set("2026-12-08", "2026-12-10", "2026-12-12", "2026-12-15", "2026-12-17", "2026-12-19");
    expect(recentRate(gym, "2026-12-21", "2026-12-08", 3, 14)).toBeCloseTo(1);
    // Daily target, 6 of 14: under half.
    expect(recentRate(gym, "2026-12-21", "2026-12-08", 7, 14)).toBeCloseTo(6 / 14);
  });
});

describe("parseHabitPatch", () => {
  it("accepts and tidies valid fields", () => {
    expect(parseHabitPatch({ title: " Read  15 min ", cue: "", targetPerWeek: 5, color: "#3b7ea1" })).toEqual({
      title: "Read 15 min",
      cue: null,
      targetPerWeek: 5,
      color: "#3b7ea1",
    });
  });
  it("rejects bad values", () => {
    expect(typeof parseHabitPatch({ targetPerWeek: 8 })).toBe("string");
    expect(typeof parseHabitPatch({ targetPerWeek: 2.5 })).toBe("string");
    expect(typeof parseHabitPatch({ color: "red" })).toBe("string");
  });
});

describe("isCheckDate", () => {
  it("allows real past dates and tomorrow (timezones), nothing later", () => {
    expect(isCheckDate("2026-12-21", "2026-12-21")).toBe(true);
    expect(isCheckDate("2026-12-22", "2026-12-21")).toBe(true);
    expect(isCheckDate("2026-12-23", "2026-12-21")).toBe(false);
    expect(isCheckDate("2026-02-30", "2026-12-21")).toBe(false);
  });
});
