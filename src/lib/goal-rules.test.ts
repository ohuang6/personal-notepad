import { describe, expect, it } from "vitest";

import {
  compareGoals,
  daysUntil,
  goalBlurb,
  goalProgress,
  horizonLabel,
  nextMilestone,
  parseGoalPatch,
  type GoalSummary,
} from "./goal-rules";

describe("goalProgress", () => {
  it("counts ticked task lines", () => {
    const text = "Why\n\n- [x] one\n- [ ] two\n* [X] three\n1. [ ] four\n  - [x] nested";
    expect(goalProgress(text)).toEqual({ done: 3, total: 5, ratio: 0.6 });
  });

  it("is zero with no milestones", () => {
    expect(goalProgress("just prose\n- a bullet")).toEqual({ done: 0, total: 0, ratio: 0 });
  });

  it("doesn't count an empty task line", () => {
    expect(goalProgress("- [ ] \n- [x] done\n- [ ]")).toEqual({ done: 1, total: 1, ratio: 1 });
  });

  it("ignores tasks inside code fences", () => {
    expect(goalProgress("```\n- [x] not real\n```\n- [ ] real").total).toBe(1);
  });
});

describe("nextMilestone / goalBlurb", () => {
  const text = "# Plan\n\nRun a **marathon** under [four hours](http://x).\n\n- [x] 10k\n- [ ] half *marathon*\n- [ ] full";
  it("finds the first open milestone", () => expect(nextMilestone(text)).toBe("half marathon"));
  it("finds the first prose line", () => expect(goalBlurb(text)).toBe("Run a marathon under four hours."));
  it("returns null when everything is done", () => expect(nextMilestone("- [x] a")).toBeNull());
  it("shows no blurb for the old empty prompt", () =>
    expect(goalBlurb("Why this matters to me: \n\n## Milestones\n- [ ] \n")).toBeNull());
});

describe("dates", () => {
  it("counts whole days between date keys", () => {
    expect(daysUntil("2026-12-22", "2026-12-21")).toBe(1);
    expect(daysUntil("2027-12-21", "2026-12-21")).toBe(365);
    expect(daysUntil("2026-12-01", "2026-12-21")).toBe(-20);
  });

  it("describes a horizon roughly", () => {
    expect(horizonLabel(0)).toBe("today");
    expect(horizonLabel(1)).toBe("tomorrow");
    expect(horizonLabel(5)).toBe("in 5 days");
    expect(horizonLabel(21)).toBe("in 3 weeks");
    expect(horizonLabel(182)).toBe("in 6 months");
    expect(horizonLabel(-30)).toBe("4 weeks ago");
    expect(horizonLabel(900)).toBe("in 2.5 years");
  });
});

describe("parseGoalPatch", () => {
  it("keeps only known, valid fields", () => {
    expect(parseGoalPatch({ title: "  Run   far ", area: "", targetDate: "2027-05-01", extra: 1 })).toEqual({
      title: "Run far",
      area: null,
      targetDate: "2027-05-01",
    });
  });

  it("rejects bad values", () => {
    expect(typeof parseGoalPatch({ status: "deleted" })).toBe("string");
    expect(typeof parseGoalPatch({ targetDate: "2027-02-30" })).toBe("string");
    expect(typeof parseGoalPatch({ content: 4 })).toBe("string");
    expect(typeof parseGoalPatch(null)).toBe("string");
  });

  it("has no way to express deletion", () => {
    expect(parseGoalPatch({ deleted: true, deletedAt: "now" })).toEqual({});
  });
});

describe("compareGoals", () => {
  const goal = (id: string, targetDate: string | null, createdAt: string): GoalSummary => ({
    id,
    title: id,
    content: "",
    area: null,
    status: "active",
    targetDate,
    achievedAt: null,
    createdAt,
    updatedAt: createdAt,
  });

  it("puts the soonest deadline first and undated last", () => {
    const sorted = [
      goal("undated", null, "2026-01-01"),
      goal("later", "2028-01-01", "2026-01-02"),
      goal("sooner", "2027-01-01", "2026-01-03"),
    ].sort(compareGoals);
    expect(sorted.map((g) => g.id)).toEqual(["sooner", "later", "undated"]);
  });
});
