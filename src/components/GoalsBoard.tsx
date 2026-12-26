"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { localDateKey } from "@/lib/format";
import {
  compareGoals,
  daysUntil,
  goalBlurb,
  goalProgress,
  horizonLabel,
  nextMilestone,
  type GoalStatus,
  type GoalSummary,
} from "@/lib/goal-rules";

import { useNotes, useSidebar } from "./AppShell";
import { ConfirmByTyping } from "./ConfirmByTyping";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { DotsIcon } from "./SidebarRows";
import { areaHue, Ring } from "./GoalBits";
import { GoalSheet, type GoalView } from "./GoalSheet";

const TABS: { status: GoalStatus; label: string }[] = [
  { status: "active", label: "In motion" },
  { status: "achieved", label: "Achieved" },
  { status: "archived", label: "Archived" },
];


export function GoalsBoard({ initialGoals }: { initialGoals: GoalSummary[] }) {
  const [goals, setGoals] = useState(initialGoals);
  const [tab, setTab] = useState<GoalStatus>("active");
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Local date only after mount: the server is in UTC.
  const [today, setToday] = useState<string | null>(null);
  const { setOpen } = useSidebar();
  const { notes, refresh, renameGoal } = useNotes();
  const [openView, setOpenView] = useState<GoalView>("plan");
  // Asking to delete, by typing the goal's name.
  const [confirming, setConfirming] = useState<GoalSummary | null>(null);
  const params = useSearchParams();

  useEffect(() => setToday(localDateKey()), []);

  /*
   * A goal's note links back with ?goal=<id>&view=notes (or journal). Open that goal, then
   * drop the parameter so the same link works again after the sheet closes.
   */
  const linked = params.get("goal");
  const view = params.get("view");
  const linkedView: GoalView = view === "notes" || view === "journal" ? view : "plan";
  useEffect(() => {
    if (!linked) return;
    const goal = goals.find((candidate) => candidate.id === linked);
    window.history.replaceState(null, "", "/goals");
    if (!goal) return;
    setTab(goal.status === "paused" ? "active" : goal.status);
    setOpenView(linkedView);
    setOpenId(goal.id);
    // Only when the link changes, not whenever a goal is edited.
  }, [linked, linkedView]);

  const noteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      if (note.goalId && !note.journalDate && note.deletedAt === null) counts.set(note.goalId, (counts.get(note.goalId) ?? 0) + 1);
    }
    return counts;
  }, [notes]);
  useEffect(() => {
    document.title = "Goals · Owen";
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [error]);

  const counts = useMemo(() => {
    const result: Record<GoalStatus, number> = { active: 0, paused: 0, achieved: 0, archived: 0 };
    // "paused" is no longer offered; any old paused goal is shown as in motion.
    for (const goal of goals) result[goal.status === "paused" ? "active" : goal.status] += 1;
    return result;
  }, [goals]);

  const visible = useMemo(() => goals.filter((goal) => (goal.status === "paused" ? "active" : goal.status) === tab).sort(compareGoals), [goals, tab]);

  const areas = useMemo(
    () => [...new Set(goals.map((goal) => goal.area).filter((area): area is string => !!area))].sort(),
    [goals],
  );

  const overall = useMemo(() => {
    let done = 0;
    let total = 0;
    for (const goal of goals) {
      if (goal.status !== "active") continue;
      const progress = goalProgress(goal.content);
      done += progress.done;
      total += progress.total;
    }
    return { done, total };
  }, [goals]);

  const achievedThisYear = today
    ? goals.filter((goal) => goal.achievedAt && goal.achievedAt.slice(0, 4) === today.slice(0, 4)).length
    : 0;

  // The last deleted goal, for Undo.
  const [deleted, setDeleted] = useState<GoalSummary | null>(null);
  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(null), 8000);
    return () => clearTimeout(timer);
  }, [deleted]);

  /** Hides it now; puts it back if the server refuses. The row is only ever soft-deleted. */
  async function deleteGoal(goal: GoalSummary) {
    setConfirming(null);
    setOpenId(null);
    setGoals((current) => current.filter((candidate) => candidate.id !== goal.id));
    const response = await fetch(`/api/goals/${goal.id}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      setGoals((current) => [...current, goal]);
      setError("Couldn't delete that goal — try again");
      return;
    }
    setDeleted(goal);
    // Its notes aren't deleted with it: the list now files them in the sidebar.
    void refresh();
  }

  async function undoDelete() {
    const goal = deleted;
    if (!goal) return;
    setDeleted(null);
    const response = await fetch(`/api/goals/${goal.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restore: true }),
    }).catch(() => null);
    if (!response?.ok) {
      setError("Couldn't restore that goal");
      return;
    }
    const { goal: restored } = (await response.json()) as { goal: GoalSummary };
    setGoals((current) => [...current, restored]);
    // And its notes go back onto it.
    void refresh();
  }

  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number } | null>(null);

  /** A status change from the card's menu: shown at once, undone if refused. */
  async function changeStatus(goal: GoalSummary, status: GoalStatus) {
    replace({ ...goal, status });
    const response = await fetch(`/api/goals/${goal.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    }).catch(() => null);
    if (!response?.ok) {
      replace(goal);
      setError("Couldn't change that goal — try again");
      return;
    }
    const { goal: updated } = (await response.json()) as { goal: GoalSummary };
    replace(updated);
  }

  function cardMenu(goal: GoalSummary): MenuItem[] {
    const moves: { status: GoalStatus; label: string }[] = [
      { status: "active", label: "Move back to In motion" },
      { status: "achieved", label: "Mark achieved" },
      { status: "archived", label: "Archive" },
    ];
    return [
      { label: "Open", onSelect: () => open(goal.id) },
      ...((noteCounts.get(goal.id) ?? 0) > 0 ? [{ label: "Open notes", onSelect: () => open(goal.id, "notes") }] : []),
      { label: "Open journal", onSelect: () => open(goal.id, "journal") },
      ...moves
        .filter((move) => move.status !== (goal.status === "paused" ? "active" : goal.status))
        .map((move, index) => ({
          label: move.label,
          separated: index === 0,
          onSelect: () => void changeStatus(goal, move.status),
        })),
      // Opens a dialog that wants the goal's name typed before it will delete.
      { label: "Delete…", danger: true, separated: true, onSelect: () => setConfirming(goal) },
    ];
  }

  const replace = useCallback(
    (goal: GoalSummary) => {
      setGoals((current) => current.map((candidate) => (candidate.id === goal.id ? goal : candidate)));
      renameGoal(goal.id, goal.title);
    },
    [renameGoal],
  );

  function open(id: string, view: GoalView = "plan") {
    setOpenView(view);
    setOpenId(id);
  }

  const creating = useRef(false);
  async function createGoal() {
    if (creating.current) return;
    creating.current = true;
    try {
      const response = await fetch("/api/goals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "", content: "", status: "active" }),
      });
      if (!response.ok) {
        setError("Couldn't create a goal — are you online?");
        return;
      }
      const { goal } = (await response.json()) as { goal: GoalSummary };
      setGoals((current) => [...current, goal]);
      setTab("active");
      open(goal.id);
    } finally {
      creating.current = false;
    }
  }

  const openGoal = goals.find((goal) => goal.id === openId) ?? null;
  // Everything that outlives the goal being deleted: its notes and its journal.
  const attached = confirming
    ? notes.filter((note) => note.goalId === confirming.id && note.deletedAt === null).length
    : 0;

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
          onClick={() => void createGoal()}
          className="flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-medium text-canvas shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98]"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          New goal
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[64rem] px-5 pb-24 sm:px-10">
          <div className="pt-4 pb-8 sm:pt-8">
            <p className="text-[12px] font-medium tracking-[0.14em] text-accent uppercase">The long game</p>
            <h1 className="mt-2 font-display text-[40px] leading-[1.05] tracking-tight sm:text-[52px]">Goals</h1>
            <p className="mt-3 max-w-[34rem] text-[15px] leading-relaxed text-ink-muted">
              {counts.active === 0
                ? "Nothing in motion yet. Write down something you want to be true a year from now."
                : `${counts.active} in motion${
                    overall.total ? ` · ${overall.done} of ${overall.total} milestones done` : ""
                  }${achievedThisYear ? ` · ${achievedThisYear} achieved this year` : ""}.`}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Goal status"
            className="mb-8 flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-line bg-panel p-1"
          >
            {TABS.map(({ status, label }) => (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={tab === status}
                onClick={() => setTab(status)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] transition-colors ${
                  tab === status ? "bg-canvas text-ink shadow-sm" : "text-ink-muted hover:text-ink"
                }`}
              >
                {label}
                <span className="text-[11.5px] tabular-nums text-ink-faint">{counts[status]}</span>
              </button>
            ))}
          </div>

          {visible.length === 0 ? (
            <EmptyState tab={tab} onCreate={() => void createGoal()} />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((goal, index) => (
                <li key={goal.id} className="np-rise" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
                  <GoalCard
                    goal={goal}
                    today={today}
                    noteCount={noteCounts.get(goal.id) ?? 0}
                    onOpen={() => open(goal.id)}
                    onMenu={(x, y) => setMenu({ items: cardMenu(goal), x, y })}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {openGoal && (
        <GoalSheet
          key={openGoal.id}
          goal={openGoal}
          areas={areas}
          today={today}
          onChange={replace}
          onError={setError}
          onClose={() => setOpenId(null)}
          onRequestDelete={() => setConfirming(openGoal)}
          initialView={openView}
        />
      )}

      {confirming && (
        <ConfirmByTyping
          title="Delete this goal?"
          phrase={confirming.title.trim() || "delete"}
          confirmLabel="Delete goal"
          onConfirm={() => void deleteGoal(confirming)}
          onCancel={() => setConfirming(null)}
        >
          <p>
            “{confirming.title.trim() || "Untitled goal"}” and its milestones will be removed from your goals. It stays in
            backups, and you can undo straight after.
          </p>
          {attached > 0 && (
            <p className="mt-2">
              {attached === 1 ? "The note or journal entry" : `The ${attached} notes and journal entries`} on it{" "}
              {attached === 1 ? "isn't deleted — it moves" : "aren't deleted — they move"} to Notes in the sidebar.
            </p>
          )}
        </ConfirmByTyping>
      )}

      {menu && (
        <ContextMenu
          key={`${menu.x}:${menu.y}`}
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}

      {deleted && (
        <div className="np-pop fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink py-2 pr-2 pl-4 text-[13px] text-canvas shadow-[var(--shadow)]">
          <span className="max-w-[16rem] truncate">Deleted “{deleted.title || "Untitled goal"}”</span>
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

function GoalCard({
  goal,
  today,
  noteCount,
  onOpen,
  onMenu,
}: {
  goal: GoalSummary;
  today: string | null;
  noteCount: number;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const progress = goalProgress(goal.content);
  const next = goal.status === "active" ? nextMilestone(goal.content) : null;
  const blurb = goalBlurb(goal.content);
  const days = today && goal.targetDate ? daysUntil(goal.targetDate, today) : null;
  const overdue = days !== null && days < 0 && goal.status === "active";
  const complete = progress.total > 0 && progress.done === progress.total;

  return (
    <div className="group relative h-full transition-transform hover:-translate-y-0.5">
      <button
        type="button"
        onClick={onOpen}
        onContextMenu={(event) => {
          event.preventDefault();
          onMenu(event.clientX, event.clientY);
        }}
        className="flex h-full w-full flex-col rounded-2xl border border-line bg-canvas p-5 text-left shadow-[0_1px_0_rgba(0,0,0,0.02)] transition-all group-hover:border-line-strong group-hover:shadow-[var(--shadow)]"
      >
        {/* Always present, so the menu button above has a row of its own and never sits on the ring. */}
        <span className="mb-2.5 flex h-4 items-center gap-1.5 pr-8 text-[11px] font-medium tracking-[0.1em] text-ink-muted uppercase">
          {goal.area && (
            <>
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: areaHue(goal.area) }} />
              <span className="truncate">{goal.area}</span>
            </>
          )}
        </span>
        <div className="flex items-start gap-3">
          <h3 className="min-w-0 flex-1 font-display text-[20px] leading-snug tracking-tight">
            {goal.title || <span className="text-ink-faint">Untitled goal</span>}
          </h3>
          {progress.total > 0 && <Ring ratio={progress.ratio} complete={complete || goal.status === "achieved"} />}
        </div>

        {blurb && <p className="mt-2 line-clamp-2 text-[13.5px] leading-relaxed text-ink-muted">{blurb}</p>}

        <div className="flex-1" />

        {next && (
          <p className="mt-4 flex items-start gap-2 text-[13px] text-ink">
            <span className="mt-[5px] h-[9px] w-[9px] shrink-0 rounded-[3px] border-[1.5px] border-accent" />
            <span className="line-clamp-2">{next}</span>
          </p>
        )}

        <div className="mt-4 flex items-center gap-2 border-t border-line pt-3 text-[12px] text-ink-faint">
          {progress.total > 0 ? (
            <span className="tabular-nums">
              {progress.done}/{progress.total} milestones
            </span>
          ) : (
            <span>No milestones yet</span>
          )}
          {noteCount > 0 && (
            <span className="tabular-nums">
              · {noteCount} note{noteCount === 1 ? "" : "s"}
            </span>
          )}
          <span className="flex-1" />
          {goal.status === "achieved" && goal.achievedAt ? (
            <span className="font-medium text-accent">Achieved {goal.achievedAt.slice(0, 4)}</span>
          ) : (
            goal.targetDate && (
              <span className={overdue ? "font-medium text-danger" : ""} suppressHydrationWarning>
                {days !== null ? horizonLabel(days) : ""}
              </span>
            )
          )}
        </div>
      </button>
      <button
        type="button"
        aria-label={`Actions for ${goal.title || "Untitled goal"}`}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          onMenu(rect.right - 180, rect.bottom + 4);
        }}
        className="absolute top-3.5 right-3.5 rounded-lg p-1 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
      >
        <DotsIcon />
      </button>
    </div>
  );
}

function EmptyState({ tab, onCreate }: { tab: GoalStatus; onCreate: () => void }) {
  const copy: Record<GoalStatus, string> = {
    active: "Big, slow things belong here — the ones a todo list loses track of.",
    paused: "",
    achieved: "Achieved goals land here. The first one is the best one.",
    archived: "Archived goals rest here. Archiving is never permanent — reopen one any time.",
  };
  return (
    <div className="rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
      <p className="mx-auto max-w-[26rem] text-[14px] leading-relaxed text-balance text-ink-muted">{copy[tab]}</p>
      {tab === "active" && (
        <button
          type="button"
          onClick={onCreate}
          className="mt-5 rounded-full border border-line-strong px-4 py-1.5 text-[13px] text-ink transition-colors hover:bg-hover"
        >
          Set your first goal
        </button>
      )}
    </div>
  );
}
