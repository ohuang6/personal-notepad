"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { localDateKey, shiftDateKey, startOfWeekKey } from "@/lib/format";
import {
  HABIT_COLORS,
  recentRate,
  streakOf,
  weekCount,
  type HabitPatch,
  type HabitSummary,
} from "@/lib/habit-rules";

import { useSidebar } from "./AppShell";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { DotsIcon } from "./SidebarRows";

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const GRID_WEEKS = 26;

type Draft = { id: string | null; title: string; cue: string; targetPerWeek: number; color: string };

/**
 * Habits, Atomic Habits style: each one a behaviour and its cue, checked off
 * day by day, with streaks, the week's tally against its target and a grid of
 * every day done — progress you can see growing is what makes it satisfying.
 *
 * Check-ins are optimistic: the box fills the instant it's pressed, and is
 * put back if the server says no.
 */
export function HabitsBoard({ initialHabits }: { initialHabits: HabitSummary[] }) {
  const [habits, setHabits] = useState(initialHabits);
  const [today, setToday] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<HabitSummary | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const { setOpen } = useSidebar();

  useEffect(() => {
    setToday(localDateKey());
    document.title = "Habits · Owen";
    // Roll over at midnight without a reload.
    const timer = setInterval(() => setToday(localDateKey()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(null), 8000);
    return () => clearTimeout(timer);
  }, [deleted]);

  const active = habits.filter((habit) => !habit.archivedAt);
  const archived = habits.filter((habit) => habit.archivedAt);
  const doneToday = today ? active.filter((habit) => habit.days.includes(today)).length : 0;

  async function request(url: string, method: string, body?: unknown): Promise<Response | null> {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => null);
    if (!response?.ok) {
      const data = (await response?.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? "You're offline — try again in a moment");
      return null;
    }
    return response;
  }

  async function toggle(habit: HabitSummary, day: string) {
    const done = !habit.days.includes(day);
    const apply = (on: boolean) =>
      setHabits((current) =>
        current.map((candidate) =>
          candidate.id === habit.id
            ? {
                ...candidate,
                days: on
                  ? [...candidate.days.filter((d) => d !== day), day].sort()
                  : candidate.days.filter((d) => d !== day),
              }
            : candidate,
        ),
      );
    apply(done);
    if (!(await request(`/api/habits/${habit.id}/checks`, "PUT", { date: day, done }))) apply(!done);
  }

  async function save(value: Draft) {
    const body: HabitPatch = {
      title: value.title,
      cue: value.cue,
      targetPerWeek: value.targetPerWeek,
      color: value.color,
    };
    if (value.id) {
      const response = await request(`/api/habits/${value.id}`, "PATCH", body);
      if (!response) return;
      setHabits((current) =>
        current.map((habit) =>
          habit.id === value.id ? { ...habit, ...body, cue: value.cue.trim() || null, title: value.title.trim() } : habit,
        ),
      );
    } else {
      const response = await request("/api/habits", "POST", body);
      if (!response) return;
      const { habit } = (await response.json()) as { habit: HabitSummary };
      setHabits((current) => [...current, habit]);
    }
    setDraft(null);
  }

  async function setArchived(habit: HabitSummary, archived: boolean) {
    if (!(await request(`/api/habits/${habit.id}`, "PATCH", { archived }))) return;
    setHabits((current) =>
      current.map((candidate) =>
        candidate.id === habit.id ? { ...candidate, archivedAt: archived ? new Date().toISOString() : null } : candidate,
      ),
    );
  }

  async function remove(habit: HabitSummary) {
    setHabits((current) => current.filter((candidate) => candidate.id !== habit.id));
    if (!(await request(`/api/habits/${habit.id}`, "DELETE"))) {
      setHabits((current) => [...current, habit]);
      return;
    }
    setDeleted(habit);
  }

  async function undoDelete() {
    const habit = deleted;
    if (!habit) return;
    setDeleted(null);
    if (await request(`/api/habits/${habit.id}`, "PATCH", { restore: true })) {
      setHabits((current) => [...current, habit].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    }
  }

  function menuFor(habit: HabitSummary): MenuItem[] {
    return [
      {
        label: "Edit",
        onSelect: () =>
          setDraft({
            id: habit.id,
            title: habit.title,
            cue: habit.cue ?? "",
            targetPerWeek: habit.targetPerWeek,
            color: habit.color,
          }),
      },
      habit.archivedAt
        ? { label: "Unarchive", onSelect: () => void setArchived(habit, false) }
        : { label: "Archive", onSelect: () => void setArchived(habit, true) },
      { label: "Delete", danger: true, confirm: true, separated: true, onSelect: () => void remove(habit) },
    ];
  }

  function openNew() {
    const used = new Set(habits.map((habit) => habit.color));
    setDraft({
      id: null,
      title: "",
      cue: "",
      targetPerWeek: 7,
      color: HABIT_COLORS.find((color) => !used.has(color)) ?? HABIT_COLORS[0],
    });
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 px-3 sm:px-5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          className="-ml-1 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-hover hover:text-ink md:hidden"
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
            <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        <div className="flex-1" />
        {error && (
          <span className="text-[12px] text-danger" role="status">
            {error}
          </span>
        )}
        <button
          type="button"
          onClick={openNew}
          className="flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-medium text-canvas shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98]"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          New habit
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[56rem] px-5 pb-24 sm:px-10">
          <div className="flex items-end gap-6 pt-4 pb-8 sm:pt-8">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium tracking-[0.14em] text-accent uppercase">Make it satisfying</p>
              <h1 className="mt-2 font-display text-[40px] leading-[1.05] tracking-tight sm:text-[52px]">Habits</h1>
              <p className="mt-3 text-[15px] text-ink-muted">
                {active.length === 0
                  ? "Small things, done often. Every box you tick is a vote for who you want to be."
                  : doneToday === active.length && today
                    ? "Everything done today. That's a vote for who you're becoming."
                    : `${doneToday} of ${active.length} done today.`}
              </p>
            </div>
            {active.length > 0 && today && <TodayRing done={doneToday} total={active.length} />}
          </div>

          {active.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
              <p className="mx-auto max-w-[28rem] text-[14px] leading-relaxed text-balance text-ink-muted">
                Write a habit as an intention: <span className="text-ink">what</span> you&apos;ll do and{" "}
                <span className="text-ink">when</span>. “Read 15 minutes — every night before bed.”
              </p>
              <button
                type="button"
                onClick={openNew}
                className="mt-5 rounded-full border border-line-strong px-4 py-1.5 text-[13px] text-ink transition-colors hover:bg-hover"
              >
                Start your first habit
              </button>
            </div>
          ) : (
            <ul className="space-y-4">
              {active.map((habit, index) => (
                <li key={habit.id} className="np-rise" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
                  <HabitCard
                    habit={habit}
                    today={today}
                    onToggle={(day) => void toggle(habit, day)}
                    onMenu={(x, y) => setMenu({ items: menuFor(habit), x, y })}
                  />
                </li>
              ))}
            </ul>
          )}

          {archived.length > 0 && (
            <section className="mt-10">
              <button
                type="button"
                onClick={() => setShowArchived((current) => !current)}
                className="text-[12px] font-medium tracking-[0.1em] text-ink-faint uppercase hover:text-ink"
              >
                Archived · {archived.length} {showArchived ? "▾" : "▸"}
              </button>
              {showArchived && (
                <ul className="mt-3 space-y-4 opacity-75">
                  {archived.map((habit) => (
                    <li key={habit.id}>
                      <HabitCard
                        habit={habit}
                        today={today}
                        onToggle={(day) => void toggle(habit, day)}
                        onMenu={(x, y) => setMenu({ items: menuFor(habit), x, y })}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>

      {menu && (
        <ContextMenu key={`${menu.x}:${menu.y}`} x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}

      {draft && <HabitForm draft={draft} onSave={(value) => void save(value)} onClose={() => setDraft(null)} />}

      {deleted && (
        <div className="np-pop fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink py-2 pr-2 pl-4 text-[13px] text-canvas shadow-[var(--shadow)]">
          <span className="max-w-[16rem] truncate">Deleted “{deleted.title}”</span>
          <button
            type="button"
            onClick={() => void undoDelete()}
            className="rounded-full bg-canvas/15 px-3 py-1 font-medium transition-colors hover:bg-canvas/25"
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

function TodayRing({ done, total }: { done: number; total: number }) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const complete = done === total;
  return (
    <div className="relative hidden h-[68px] w-[68px] shrink-0 sm:block" title={`${done} of ${total} today`}>
      <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--line)" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - done / total)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span
        className={`absolute inset-0 flex items-center justify-center font-display text-[17px] tabular-nums ${
          complete ? "text-accent" : ""
        }`}
      >
        {complete ? "✓" : `${done}/${total}`}
      </span>
    </div>
  );
}

function HabitCard({
  habit,
  today,
  onToggle,
  onMenu,
}: {
  habit: HabitSummary;
  today: string | null;
  onToggle: (day: string) => void;
  onMenu: (x: number, y: number) => void;
}) {
  const done = useMemo(() => new Set(habit.days), [habit.days]);
  const checkedToday = today ? done.has(today) : false;
  const weekStart = today ? startOfWeekKey(today) : null;
  const thisWeek = weekStart ? weekCount(done, weekStart) : 0;
  const weekMet = thisWeek >= habit.targetPerWeek;
  const streak = today ? streakOf(done, today, habit.targetPerWeek) : null;
  // Measured from when tracking began: creation, or the first day filled in before it.
  const began = [localDateKey(new Date(habit.createdAt)), ...habit.days].sort()[0];
  const rate = today ? recentRate(done, today, began, habit.targetPerWeek) : 0;

  return (
    <article
      className="rounded-2xl border border-line bg-canvas p-5 shadow-[0_1px_0_rgba(0,0,0,0.02)] sm:p-6"
      style={{ "--habit": habit.color } as React.CSSProperties}
    >
      <div className="flex items-start gap-4">
        <CheckButton checked={checkedToday} disabled={!today} onClick={() => today && onToggle(today)} label={habit.title} />

        <div className="min-w-0 flex-1 pt-0.5">
          <h3 className="truncate font-display text-[21px] leading-snug tracking-tight">{habit.title}</h3>
          <p className="mt-0.5 truncate text-[13.5px] text-ink-muted">
            {habit.cue ?? (habit.targetPerWeek === 7 ? "Every day" : `${habit.targetPerWeek} days a week`)}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {streak && streak.current > 0 && (
            <span
              className="hidden items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] font-medium sm:flex"
              style={{ backgroundColor: "color-mix(in srgb, var(--habit) 14%, transparent)", color: "var(--habit)" }}
              title={`Best: ${streak.best} ${streak.unit}${streak.best === 1 ? "" : "s"}`}
            >
              <FlameIcon />
              {streak.current} {streak.unit}
              {streak.current === 1 ? "" : "s"}
            </span>
          )}
          <button
            type="button"
            aria-label={`Actions for ${habit.title}`}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              onMenu(rect.right - 180, rect.bottom + 4);
            }}
            className="rounded-lg p-1 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <DotsIcon />
          </button>
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-end">
        {/* This week, day by day — tap any past day to fill it in. */}
        <div className="shrink-0">
          <p className="mb-2 flex items-center gap-2 text-[11.5px] font-medium tracking-[0.08em] text-ink-faint uppercase">
            This week
            <span
              className={`rounded-full px-1.5 py-px text-[11px] tracking-normal tabular-nums normal-case ${
                weekMet ? "text-canvas" : "bg-hover text-ink-muted"
              }`}
              style={weekMet ? { backgroundColor: "var(--habit)" } : undefined}
            >
              {thisWeek}/{habit.targetPerWeek}
              {weekMet ? " ✓" : ""}
            </span>
          </p>
          <div className="flex gap-1.5">
            {weekStart &&
              Array.from({ length: 7 }, (_, index) => {
                const day = shiftDateKey(weekStart, index);
                const future = today !== null && day > today;
                const on = done.has(day);
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={future}
                    onClick={() => onToggle(day)}
                    title={day}
                    aria-pressed={on}
                    className={`flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-medium transition-all active:scale-90 disabled:cursor-default ${
                      on ? "text-canvas" : future ? "border border-dashed border-line text-ink-faint/50" : "bg-hover text-ink-faint hover:text-ink"
                    } ${day === today ? "ring-2 ring-offset-2 ring-offset-canvas" : ""}`}
                    style={{
                      ...(on ? { backgroundColor: "var(--habit)" } : {}),
                      ...(day === today ? ({ "--tw-ring-color": "color-mix(in srgb, var(--habit) 55%, transparent)" } as React.CSSProperties) : {}),
                    }}
                  >
                    {WEEKDAYS[index]}
                  </button>
                );
              })}
          </div>
        </div>

        <div className="min-w-0 flex-1">
          {today && <HabitGrid done={done} today={today} onToggle={onToggle} />}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-3 text-[12px] text-ink-faint">
        {streak && (
          <span>
            Best streak{" "}
            <span className="text-ink-muted tabular-nums">
              {streak.best} {streak.unit}
              {streak.best === 1 ? "" : "s"}
            </span>
          </span>
        )}
        <span>
          Last 4 weeks <span className="text-ink-muted tabular-nums">{Math.round(rate * 100)}%</span>
        </span>
        <span>
          All time <span className="text-ink-muted tabular-nums">{habit.days.length}</span> check-ins
        </span>
      </div>
    </article>
  );
}

/** The big box for today. Filling it pops, and a ring ripples out — a small reward, on purpose. */
function CheckButton({
  checked,
  disabled,
  onClick,
  label,
}: {
  checked: boolean;
  disabled: boolean;
  onClick: () => void;
  label: string;
}) {
  // Celebrate the tick itself, not every checked box on every page load.
  const [celebrate, setCelebrate] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        setCelebrate(!checked);
        onClick();
      }}
      disabled={disabled}
      aria-pressed={checked}
      aria-label={checked ? `Undo today for ${label}` : `Done today: ${label}`}
      className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 transition-colors active:scale-95 ${
        checked
          ? `border-transparent text-white ${celebrate ? "np-check np-ripple" : ""}`
          : "border-line-strong hover:border-[var(--habit)]"
      }`}
      style={checked ? { backgroundColor: "var(--habit)" } : undefined}
    >
      <svg viewBox="0 0 16 16" className={`h-5 w-5 ${checked ? "opacity-100" : "opacity-0"}`} fill="none" aria-hidden="true">
        <path
          d="M3.5 8.4l3 3L12.5 5"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={checked && celebrate ? "np-tick" : ""}
        />
      </svg>
    </button>
  );
}

/** Half a year of days, a column per week, in the habit's colour. Past days toggle on click. */
function HabitGrid({ done, today, onToggle }: { done: Set<string>; today: string; onToggle: (day: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const weeks = useMemo(() => {
    const end = shiftDateKey(startOfWeekKey(today), 6);
    const start = shiftDateKey(startOfWeekKey(today), -7 * (GRID_WEEKS - 1));
    const result: string[][] = [];
    for (let day = start; day <= end; day = shiftDateKey(day, 1)) {
      if (result.length === 0 || result.at(-1)!.length === 7) result.push([]);
      result.at(-1)!.push(day);
    }
    return result;
  }, [today]);

  // Most recent weeks matter most; start scrolled to them on a narrow screen.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, []);

  return (
    <div ref={scroller} className="overflow-x-auto">
      <div className="ml-auto flex w-max gap-[3px]">
        {weeks.map((week) => {
          const first = week.find((day) => day.endsWith("-01"));
          return (
            <div key={week[0]} className="flex flex-col gap-[3px]">
              <span className="h-3.5 text-[10px] leading-none whitespace-nowrap text-ink-faint">
                {first ? MONTHS[Number(first.slice(5, 7)) - 1] : ""}
              </span>
              {week.map((day) => {
                const future = day > today;
                const on = done.has(day);
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={future}
                    onClick={() => onToggle(day)}
                    title={`${day}${on ? " · done" : ""}`}
                    className={`h-[11px] w-[11px] rounded-[3px] transition-transform enabled:hover:scale-125 ${
                      future ? "opacity-0" : ""
                    } ${day === today ? "ring-1 ring-ink/40 ring-offset-1 ring-offset-canvas" : ""}`}
                    style={{ backgroundColor: on ? "var(--habit)" : "var(--hover)" }}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HabitForm({
  draft,
  onSave,
  onClose,
}: {
  draft: Draft;
  onSave: (value: Draft) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(draft);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="np-fade absolute inset-0 bg-black/25 backdrop-blur-[2px] dark:bg-black/50"
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (value.title.trim()) onSave(value);
        }}
        className="np-pop relative w-full max-w-[28rem] rounded-3xl border border-line bg-canvas p-6 shadow-[var(--shadow)]"
        style={{ "--habit": value.color } as React.CSSProperties}
      >
        <h2 className="font-display text-[24px] leading-tight tracking-tight">
          {draft.id ? "Edit habit" : "New habit"}
        </h2>
        <p className="mt-1 text-[13px] text-ink-muted">I will [behaviour] [when and where].</p>

        <label className="mt-5 block">
          <span className="text-[11.5px] font-medium tracking-[0.08em] text-ink-faint uppercase">I will</span>
          <input
            autoFocus
            value={value.title}
            onChange={(event) => setValue({ ...value, title: event.target.value })}
            placeholder="Read for 15 minutes"
            className="mt-1.5 w-full rounded-xl border border-line bg-panel px-3.5 py-2.5 text-[15px] outline-none placeholder:text-ink-faint focus:border-[var(--habit)]"
          />
        </label>

        <label className="mt-4 block">
          <span className="text-[11.5px] font-medium tracking-[0.08em] text-ink-faint uppercase">When & where</span>
          <input
            value={value.cue}
            onChange={(event) => setValue({ ...value, cue: event.target.value })}
            placeholder="Every night before bed"
            className="mt-1.5 w-full rounded-xl border border-line bg-panel px-3.5 py-2.5 text-[15px] outline-none placeholder:text-ink-faint focus:border-[var(--habit)]"
          />
        </label>

        <div className="mt-4">
          <span className="text-[11.5px] font-medium tracking-[0.08em] text-ink-faint uppercase">Days a week</span>
          <div className="mt-1.5 grid grid-cols-7 gap-1 rounded-xl bg-panel p-1">
            {[1, 2, 3, 4, 5, 6, 7].map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => setValue({ ...value, targetPerWeek: count })}
                className={`rounded-lg py-1.5 text-[13px] tabular-nums transition-colors ${
                  value.targetPerWeek === count ? "text-white shadow-sm" : "text-ink-muted hover:text-ink"
                }`}
                style={value.targetPerWeek === count ? { backgroundColor: "var(--habit)" } : undefined}
              >
                {count}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <span className="text-[11.5px] font-medium tracking-[0.08em] text-ink-faint uppercase">Colour</span>
          <div className="mt-2 flex gap-2">
            {HABIT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => setValue({ ...value, color })}
                aria-label={`Colour ${color}`}
                aria-pressed={value.color === color}
                className={`h-7 w-7 rounded-full transition-transform hover:scale-110 ${
                  value.color === color ? "ring-2 ring-ink/70 ring-offset-2 ring-offset-canvas" : ""
                }`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-[13.5px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!value.title.trim()}
            className="rounded-xl px-4 py-2 text-[13.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            style={{ backgroundColor: "var(--habit)" }}
          >
            {draft.id ? "Save" : "Add habit"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function FlameIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
      <path d="M8.6 1.5c.3 2-1 3.1-2 4.2C5.6 6.8 4.5 8 4.5 10a3.5 3.5 0 0 0 7 0c0-1.3-.5-2.3-1.1-3.1.1 1-.3 1.8-1 2.1.4-2.6-.2-5.6-.8-7.5Z" />
    </svg>
  );
}
