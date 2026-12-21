"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  daysUntil,
  goalProgress,
  horizonLabel,
  type GoalPatch,
  type GoalStatus,
  type GoalSummary,
} from "@/lib/goal-rules";

import { useSidebar } from "./AppShell";
import { areaHue, Ring } from "./GoalBits";

const MarkdownEditor = dynamic(() => import("./MarkdownEditor").then((m) => m.MarkdownEditor), {
  ssr: false,
});

const AUTOSAVE_DELAY = 600;
const RETRY_DELAY = 5000;

const STATUSES: { status: GoalStatus; label: string }[] = [
  { status: "active", label: "In motion" },
  { status: "achieved", label: "Achieved" },
  { status: "archived", label: "Archived" },
];

type Text = { title: string; content: string };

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
  onDelete,
}: {
  goal: GoalSummary;
  areas: string[];
  today: string | null;
  onChange: (goal: GoalSummary) => void;
  onError: (message: string) => void;
  onClose: () => void;
  onDelete: () => void;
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

  // Delete asks twice: the first click arms it, the second deletes.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);

  async function remove() {
    // Land any pending typing first, so a restored goal comes back whole.
    await flush();
    window.localStorage.removeItem(draftKey);
    onDelete();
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
            onClick={() => (armed ? void remove() : setArmed(true))}
            className={`rounded-md px-2 py-1 text-[12.5px] transition-colors ${
              armed ? "bg-danger/10 text-danger" : "text-ink-faint hover:bg-hover hover:text-danger"
            }`}
          >
            {armed ? "Click again to delete" : "Delete"}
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

          <div className="mt-3 flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-full bg-panel p-1">
            {STATUSES.map((option) => (
              <button
                key={option.status}
                type="button"
                onClick={() => {
                  if (option.status === status) return;
                  const previous = status;
                  setStatus(option.status);
                  void setField({ status: option.status }, () => setStatus(previous));
                }}
                className={`shrink-0 rounded-full px-3 py-1 text-[12.5px] transition-colors ${
                  option.status === status
                    ? option.status === "achieved"
                      ? "bg-accent text-canvas"
                      : "bg-canvas text-ink shadow-sm"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="mt-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-line" />
            <button
              type="button"
              onClick={addMilestone}
              className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12.5px] text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              <span className="h-[9px] w-[9px] rounded-[3px] border-[1.5px] border-current" />
              Add milestone
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 px-6 pt-5 sm:px-10">
          <div className="np-editor relative h-full">
            <MarkdownEditor
              value={text.content}
              onChange={(content) => edit({ content })}
              placeholder="Goal description"
              autoFocus={!!goal.title}
              onTag={(tag) => openSearch(`#${tag}`)}
              onNotice={setNotice}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
