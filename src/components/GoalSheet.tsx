"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  deriveTitle,
  formatClockTime,
  journalLabel,
  localDateKey,
  plainLine,
  relativeTime,
  shiftDateKey,
  weekdayLabel,
} from "@/lib/format";

import {
  daysUntil,
  goalProgress,
  horizonLabel,
  type GoalPatch,
  type GoalStatus,
  type GoalSummary,
} from "@/lib/goal-rules";

import { useNotes, useSidebar, type NoteSummary } from "./AppShell";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { DotsIcon } from "./SidebarRows";
import { areaHue, Ring } from "./GoalBits";

const MarkdownEditor = dynamic(() => import("./MarkdownEditor").then((m) => m.MarkdownEditor), {
  ssr: false,
});

const AUTOSAVE_DELAY = 600;
const RETRY_DELAY = 5000;

const STATUSES: { status: GoalStatus; label: string; hint: string }[] = [
  { status: "active", label: "In motion", hint: "Working towards it" },
  { status: "achieved", label: "Achieved", hint: "Done — remembers the date" },
  { status: "archived", label: "Archived", hint: "Set aside, not deleted" },
];

type Text = { title: string; content: string };

export type GoalView = "plan" | "notes" | "journal";

/**
 * One goal, open for editing, in a sheet over the board.
 *
 * Title and body autosave the way a note does — debounced, flushed on close
 * and when the tab hides, and mirrored to localStorage until the server has
 * them, so a dropped connection can't lose a word. Area, date and status are
 * single choices and save the moment they change.
 */
export function GoalSheet({
  goal,
  areas,
  today,
  onChange,
  onError,
  onClose,
  onRequestDelete,
  initialView = "plan",
}: {
  goal: GoalSummary;
  areas: string[];
  today: string | null;
  onChange: (goal: GoalSummary) => void;
  onError: (message: string) => void;
  onClose: () => void;
  /** Asks the board to confirm (by typing the name) and delete. */
  onRequestDelete: () => void;
  initialView?: GoalView;
}) {
  const draftKey = `np:goal-draft:${goal.id}`;
  const [loaded] = useState<Text>({ title: goal.title, content: goal.content });
  const [text, setText] = useState<Text>(loaded);
  const [area, setArea] = useState(goal.area ?? "");
  const [targetDate, setTargetDate] = useState(goal.targetDate ?? "");
  const [status, setStatus] = useState<GoalStatus>(goal.status);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [notice, setNotice] = useState<string | null>(null);
  const { openSearch } = useSidebar();
  const { notes, openNote, createGoalNote, refresh } = useNotes();
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number } | null>(null);
  // The last note sent to the Trash from here, for Undo.
  const [trashed, setTrashed] = useState<NoteSummary | null>(null);
  useEffect(() => {
    if (!trashed) return;
    const timer = setTimeout(() => setTrashed(null), 8000);
    return () => clearTimeout(timer);
  }, [trashed]);
  const [view, setView] = useState<GoalView>(initialView);
  const sheetRef = useRef<HTMLDivElement>(null);

  // The goal's own notes, most recently edited first. Trashed ones are in Trash.
  const goalNotes = useMemo(
    () =>
      notes
        .filter((note) => note.goalId === goal.id && !note.journalDate && note.deletedAt === null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [notes, goal.id],
  );
  // Those with a day are its journal: newest day first, newest entry first within it.
  const entries = useMemo(
    () =>
      notes
        .filter((note) => note.goalId === goal.id && note.journalDate && note.deletedAt === null)
        .sort((a, b) => b.journalDate!.localeCompare(a.journalDate!) || b.createdAt.localeCompare(a.createdAt)),
    [notes, goal.id],
  );

  const textRef = useRef(loaded);
  const savedRef = useRef(loaded);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const patch = useCallback(
    async (body: GoalPatch, keepalive = false): Promise<GoalSummary | null> => {
      try {
        const response = await fetch(`/api/goals/${goal.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          keepalive,
        });
        if (!response.ok) return null;
        const { goal: updated } = (await response.json()) as { goal: GoalSummary };
        return updated;
      } catch {
        return null;
      }
    },
    [goal.id],
  );

  const flush = useCallback(async () => {
    const value = textRef.current;
    const saved = savedRef.current;
    const body: GoalPatch = {};
    if (value.title !== saved.title) body.title = value.title;
    if (value.content !== saved.content) body.content = value.content;
    if (Object.keys(body).length === 0) return;

    setSaveState("saving");
    const updated = await patch(body, true);
    if (!updated) {
      setSaveState("error");
      return;
    }
    savedRef.current = value;
    const current = textRef.current;
    if (current.title === value.title && current.content === value.content) {
      window.localStorage.removeItem(draftKey);
      setSaveState("saved");
    } else {
      setSaveState("dirty");
    }
    // The board shows what's on screen, not a copy that might lag the typing.
    onChangeRef.current({ ...updated, title: current.title, content: current.content });
  }, [patch, draftKey]);

  // A draft left behind means a save never landed. Trust it, and re-save.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return;
      const draft = JSON.parse(raw) as Text;
      if (draft.title === loaded.title && draft.content === loaded.content) return;
      textRef.current = draft;
      setText(draft);
      setSaveState("dirty");
    } catch {
      // A corrupt draft is ignored rather than trusted.
    }
  }, [draftKey, loaded]);

  useEffect(() => {
    if (text.title === savedRef.current.title && text.content === savedRef.current.content) return;
    const timer = setTimeout(() => void flush(), AUTOSAVE_DELAY);
    return () => clearTimeout(timer);
  }, [text, flush]);

  useEffect(() => {
    if (saveState !== "error") return;
    const timer = setTimeout(() => void flush(), RETRY_DELAY);
    return () => clearTimeout(timer);
  }, [saveState, flush]);

  useEffect(() => {
    const handleHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", handleHide);
    window.addEventListener("pagehide", handleHide);
    return () => {
      document.removeEventListener("visibilitychange", handleHide);
      window.removeEventListener("pagehide", handleHide);
      void flush();
    };
  }, [flush]);

  function edit(next: Partial<Text>) {
    const value = { ...textRef.current, ...next };
    textRef.current = value;
    setText(value);
    setSaveState("dirty");
    window.localStorage.setItem(draftKey, JSON.stringify(value));
  }

  /** Area, date, status: one click, one save, rolled back if refused. */
  async function setField(body: GoalPatch, undo: () => void) {
    const updated = await patch(body);
    if (!updated) {
      undo();
      onError("Couldn't save that change — try again");
      return;
    }
    onChangeRef.current({ ...updated, title: textRef.current.title, content: textRef.current.content });
  }

  async function requestDelete() {
    // Land any pending typing first, so a restored goal comes back whole.
    await flush();
    onRequestDelete();
  }

  /** To the Trash, like any note — restorable from there, or with Undo here. */
  async function trashNote(note: NoteSummary) {
    const response = await fetch(`/api/notes/${note.id}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      onError("Couldn't delete that note — try again");
      return;
    }
    await refresh();
    setTrashed(note);
  }

  async function restoreNote(note: NoteSummary) {
    setTrashed(null);
    const response = await fetch(`/api/notes/${note.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restore: true }),
    }).catch(() => null);
    if (!response?.ok) {
      onError("Couldn't restore that note — it's in the Trash");
      return;
    }
    await refresh();
  }

  function noteMenu(note: NoteSummary, x: number, y: number) {
    setMenu({
      x,
      y,
      items: [
        { label: "Open", onSelect: () => openNote(note.id) },
        { label: "Move to trash", danger: true, separated: true, onSelect: () => void trashNote(note) },
      ],
    });
  }

  async function newNote(as: "note" | "journal") {
    await flush();
    if (!(await createGoalNote(goal.id, as))) {
      onError(`Couldn't create ${as === "journal" ? "an entry" : "a note"} — are you online?`);
    }
  }

  function addMilestone() {
    const content = textRef.current.content;
    const lead = content === "" || content.endsWith("\n") ? "" : "\n";
    edit({ content: `${content}${lead}- [ ] ` });
  }

  const close = useCallback(() => {
    void flush();
    onClose();
  }, [flush, onClose]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // The sheet stays mounted (hidden) while one of its notes is open; keys
      // pressed in that note aren't meant for it.
      if (!sheetRef.current?.getClientRects().length) return;
      if (event.defaultPrevented) return;
      if (event.key === "Escape") close();
      if ((event.metaKey || event.ctrlKey) && event.key === "s") {
        event.preventDefault();
        void flush();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, flush]);

  const progress = goalProgress(text.content);
  const days = today && targetDate ? daysUntil(targetDate, today) : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button
        type="button"
        aria-label="Close goal"
        onClick={close}
        className="np-fade absolute inset-0 bg-black/20 backdrop-blur-[2px] dark:bg-black/45"
      />

      <div
        ref={sheetRef}
        role="dialog"
        aria-label={text.title || "Goal"}
        className="np-slide relative flex h-full w-full max-w-[44rem] flex-col border-l border-line bg-canvas shadow-[var(--shadow)] sm:rounded-l-3xl"
      >
        <div className="flex h-14 shrink-0 items-center gap-2 px-4 sm:px-6">
          <button
            type="button"
            onClick={close}
            className="-ml-1.5 flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
              <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Goals
          </button>
          <div className="flex-1" />
          {notice && <span className="text-[12px] text-danger">{notice}</span>}
          <button
            type="button"
            aria-label="Goal actions"
            aria-haspopup="menu"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({
                x: rect.right - 180,
                y: rect.bottom + 4,
                items: [{ label: "Delete goal…", danger: true, onSelect: () => void requestDelete() }],
              });
            }}
            className="rounded-md p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <DotsIcon />
          </button>
          {saveState === "error" ? (
            <span className="text-[12px] text-danger" role="status">
              Offline · kept on this device
            </span>
          ) : (
            <span
              role="status"
              aria-label={saveState === "saved" ? "Saved" : "Saving"}
              className={`h-1.5 w-1.5 rounded-full bg-ink-faint transition-opacity duration-500 ${
                saveState === "saved" ? "opacity-0" : "opacity-100"
              }`}
            />
          )}
        </div>

        <div className="shrink-0 px-6 sm:px-10">
          <div className="flex items-start gap-4">
            <textarea
              value={text.title}
              onChange={(event) => edit({ title: event.target.value.replace(/\n/g, " ") })}
              placeholder="Name the goal"
              autoFocus={!goal.title}
              rows={1}
              className="min-w-0 flex-1 resize-none bg-transparent font-display text-[30px] leading-tight tracking-tight outline-none [field-sizing:content] placeholder:text-ink-faint sm:text-[34px]"
            />
            {progress.total > 0 && (
              <div className="flex flex-col items-center pt-1.5">
                <Ring ratio={progress.ratio} complete={progress.done === progress.total} size={44} />
                <span className="mt-1 text-[11px] tabular-nums text-ink-faint">
                  {progress.done}/{progress.total}
                </span>
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
            <StatusTag
              status={status}
              onChange={(next) => {
                if (next === status) return;
                const previous = status;
                setStatus(next);
                void setField({ status: next }, () => setStatus(previous));
              }}
            />

            <label className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 focus-within:border-line-strong">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: area ? areaHue(area) : "var(--line-strong)" }}
              />
              <input
                value={area}
                list="goal-areas"
                placeholder="Area"
                onChange={(event) => setArea(event.target.value)}
                onBlur={() => {
                  const next = area.trim();
                  if (next === (goal.area ?? "")) return;
                  const previous = goal.area ?? "";
                  void setField({ area: next || null }, () => setArea(previous));
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                className="w-[7.5rem] bg-transparent outline-none placeholder:text-ink-faint"
              />
              <datalist id="goal-areas">
                {areas.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </label>

            <label className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-ink-muted focus-within:border-line-strong">
              <span>By</span>
              <input
                type="date"
                value={targetDate}
                onChange={(event) => {
                  const next = event.target.value;
                  const previous = targetDate;
                  setTargetDate(next);
                  void setField({ targetDate: next || null }, () => setTargetDate(previous));
                }}
                className="bg-transparent text-ink outline-none"
              />
              {days !== null && (
                <span className={days < 0 && status === "active" ? "text-danger" : "text-ink-faint"}>
                  {horizonLabel(days)}
                </span>
              )}
            </label>
          </div>


          <div className="mt-6 flex items-center gap-3 border-b border-line">
            <div role="tablist" aria-label="Goal sections" className="-mb-px flex gap-5">
              {(
                [
                  { id: "plan", label: "Plan", count: progress.total || null },
                  { id: "notes", label: "Notes", count: goalNotes.length || null },
                  { id: "journal", label: "Journal", count: entries.length || null },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={view === tab.id}
                  onClick={() => setView(tab.id)}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 text-[13.5px] transition-colors ${
                    view === tab.id
                      ? "border-ink font-medium text-ink"
                      : "border-transparent text-ink-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                  {tab.count !== null && (
                    <span className="text-[11.5px] tabular-nums text-ink-faint">{tab.count}</span>
                  )}
                </button>
              ))}
            </div>
            <div className="flex-1" />
            <button
              type="button"
              onClick={view === "plan" ? addMilestone : () => void newNote(view === "journal" ? "journal" : "note")}
              className="mb-2 flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12.5px] text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              {view === "plan" ? (
                <span className="h-[9px] w-[9px] rounded-[3px] border-[1.5px] border-current" />
              ) : (
                <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" aria-hidden="true">
                  <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                </svg>
              )}
              {view === "plan" ? "Add milestone" : view === "journal" ? "New entry" : "New note"}
            </button>
          </div>
        </div>

        {view === "plan" ? (
          <div className="min-h-0 flex-1 px-6 pt-5 sm:px-10">
            <div className="np-editor relative h-full">
              <MarkdownEditor
                value={text.content}
                onChange={(content) => edit({ content })}
                placeholder="Goal description"
                autoFocus={!!goal.title && initialView === "plan"}
                onTag={(tag) => openSearch(`#${tag}`)}
                onNotice={setNotice}
              />
            </div>
          </div>
        ) : (
          <GoalNotes
            key={view}
            journal={view === "journal"}
            notes={view === "journal" ? entries : goalNotes}
            onOpen={openNote}
            onMenu={noteMenu}
            onCreate={() => void newNote(view === "journal" ? "journal" : "note")}
          />
        )}

        {trashed && (
          <div className="np-pop absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink py-2 pr-2 pl-4 text-[13px] text-canvas shadow-[var(--shadow)]">
            <span className="max-w-[16rem] truncate">
              Moved “{trashed.title ?? deriveTitle(trashed.content)}” to Trash
            </span>
            <button
              type="button"
              onClick={() => void restoreNote(trashed)}
              className="rounded-full bg-canvas/15 px-3 py-1 font-medium transition-colors hover:bg-canvas/25"
            >
              Undo
            </button>
          </div>
        )}

        {menu &&
          createPortal(
            <ContextMenu key={`${menu.x}:${menu.y}`} x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />,
            document.body,
          )}
      </div>
    </div>
  );
}

/**
 * The notes attached to a goal — research, findings, anything that isn't the
 * plan itself. Each one is a full note: it opens in the editor, keeps its
 * history, and goes to the Trash like any other. The journal is the same list,
 * its entries named by their day.
 */
function GoalNotes({
  journal,
  notes,
  onOpen,
  onMenu,
  onCreate,
}: {
  journal: boolean;
  notes: NoteSummary[];
  onOpen: (id: string) => void;
  onMenu: (note: NoteSummary, x: number, y: number) => void;
  onCreate: () => void;
}) {
  if (notes.length === 0) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-6 sm:px-10">
        <button
          type="button"
          onClick={onCreate}
          className="w-full rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center transition-colors hover:bg-hover"
        >
          <span className="block font-display text-[17px] text-ink">{journal ? "Track it day by day" : "Keep what you learn here"}</span>
          <span className="mx-auto mt-1.5 block max-w-[24rem] text-[13px] leading-relaxed text-balance text-ink-muted">
            {journal
              ? "Daily progress and smaller notes, each filed under the day you wrote it."
              : "Research, findings, links, reflections — anything that belongs to this goal but isn't the plan."}
          </span>
          <span className="mt-4 inline-block rounded-full border border-line-strong px-3.5 py-1 text-[12.5px] text-ink">
            {journal ? "Write the first entry" : "Write the first note"}
          </span>
        </button>
      </div>
    );
  }

  const today = localDateKey();

  return (
    <ul className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-10 sm:px-8">
      {notes.map((note) => {
        const day = note.journalDate ? dayLabel(note.journalDate, today) : null;
        const title = note.title ?? day ?? deriveTitle(note.content);
        const named = !!(note.title || day || note.content.trim());
        const lines = note.content.split("\n").map(plainLine).filter(Boolean);
        const preview = (note.title || day ? lines[0] : lines[1]) ?? (day && !note.content.trim() ? "Empty entry" : "");
        return (
          <li key={note.id} className="group relative">
            <button
              type="button"
              onClick={() => onOpen(note.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                onMenu(note, event.clientX, event.clientY);
              }}
              className="flex w-full items-start gap-3 rounded-xl py-3 pr-10 pl-2 text-left transition-colors hover:bg-hover"
            >
              <svg viewBox="0 0 16 16" className="mt-[3px] h-4 w-4 shrink-0 text-ink-faint" fill="none" aria-hidden="true">
                <path d="M4 2.5h5.5L12.5 5.5V13a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                <path d="M6 8h4.5M6 10.5h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[14.5px] ${named ? "text-ink" : "text-ink-faint"}`}>
                  {named ? title : "Empty note"}
                </span>
                {preview && <span className="mt-0.5 block truncate text-[12.5px] text-ink-muted">{preview}</span>}
              </span>
              <span className="mt-[3px] shrink-0 text-[11.5px] text-ink-faint" suppressHydrationWarning>
                {day ? formatClockTime(note.createdAt) : relativeTime(note.updatedAt)}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Actions for ${title}`}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                onMenu(note, rect.right - 180, rect.bottom + 4);
              }}
              className="absolute top-2.5 right-1.5 rounded-lg p-1 text-ink-faint transition-colors hover:bg-active hover:text-ink"
            >
              <DotsIcon />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** "Today", "Yesterday", or "Sat, Dec 19". */
function dayLabel(key: string, today: string): string {
  if (key === today) return "Today";
  if (key === shiftDateKey(today, -1)) return "Yesterday";
  return `${weekdayLabel(key)}, ${journalLabel(key)}`;
}

/** The mark each status wears, on the tag and in its menu. */
function StatusMark({ status }: { status: GoalStatus }) {
  if (status === "achieved") {
    return (
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="currentColor" />
        <path d="m5.3 8.2 1.9 1.9 3.6-3.8" stroke="var(--canvas)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === "archived") {
    return (
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
        <rect x="2.5" y="3" width="11" height="3" rx="1" stroke="currentColor" strokeWidth="1.3" />
        <path d="M3.5 6v6a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V6M6.5 8.5h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  // In motion: a live dot with a soft halo.
  return (
    <span className="relative flex h-3.5 w-3.5 shrink-0 items-center justify-center">
      <span className="absolute h-3.5 w-3.5 rounded-full bg-accent opacity-20" />
      <span className="h-[7px] w-[7px] rounded-full bg-accent" />
    </span>
  );
}

const TAG_STYLE: Record<GoalStatus, string> = {
  active: "border-line text-ink hover:border-line-strong",
  paused: "border-line text-ink hover:border-line-strong",
  achieved: "border-transparent bg-accent-soft text-accent",
  archived: "border-dashed border-line-strong text-ink-muted hover:text-ink",
};

/**
 * A goal's status as a tag — what it *is*, not a place to switch to. Click to
 * change it from a small menu.
 */
function StatusTag({ status, onChange }: { status: GoalStatus; onChange: (status: GoalStatus) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Old "paused" goals read as in motion, as they do on the board.
  const shown = status === "paused" ? "active" : status;
  const current = STATUSES.find((option) => option.status === shown)!;

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // Close the menu, not the sheet behind it.
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 font-medium transition-colors ${TAG_STYLE[shown]}`}
      >
        <StatusMark status={shown} />
        {current.label}
        <svg viewBox="0 0 16 16" className="-mr-0.5 h-3 w-3 opacity-50" fill="none" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          className="np-pop absolute top-full left-0 z-50 mt-1.5 w-[15rem] rounded-xl border border-line bg-canvas p-1 shadow-[var(--shadow)]"
        >
          {STATUSES.map((option) => (
            <button
              key={option.status}
              type="button"
              role="menuitemradio"
              aria-checked={option.status === shown}
              onClick={() => {
                setOpen(false);
                onChange(option.status);
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover"
            >
              <span className={option.status === "archived" ? "text-ink-muted" : "text-accent"}>
                <StatusMark status={option.status} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-ink">{option.label}</span>
                <span className="block text-[11.5px] text-ink-faint">{option.hint}</span>
              </span>
              {option.status === shown && (
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 text-ink-muted" fill="none" aria-hidden="true">
                  <path d="m3.5 8.5 3 3 6-6.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
