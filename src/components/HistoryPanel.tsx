"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { relativeTime } from "@/lib/format";

type Revision = { id: string; reason: string; createdAt: string; length: number; preview: string };

const REASONS: Record<string, string> = {
  session: "Before an editing session",
  shrink: "Before a big deletion",
  conflict: "Kept from an edit conflict",
  draft: "Unsaved text from a device",
  restore: "Before restoring a version",
};

/**
 * A note's past versions, newest first. Pick one to read it in full; restoring
 * puts its text back in the editor (and the text it replaces into history, so
 * a restore can itself be undone).
 */
export function HistoryPanel({
  noteId,
  current,
  onRestore,
  onClose,
}: {
  noteId: string;
  current: string;
  onRestore: (text: string) => void;
  onClose: () => void;
}) {
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/notes/${noteId}/revisions`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: { revisions: Revision[] }) => live && setRevisions(data.revisions))
      .catch(() => live && setError("Couldn't load the history — are you online?"));
    return () => {
      live = false;
    };
  }, [noteId]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    setText(null);
    fetch(`/api/notes/${noteId}/revisions/${selected}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: { revision: { content: string } }) => live && setText(data.revision.content))
      .catch(() => live && setError("Couldn't load that version"));
    return () => {
      live = false;
    };
  }, [noteId, selected]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close history"
        onClick={onClose}
        className="np-fade absolute inset-0 bg-black/20 backdrop-blur-[2px] dark:bg-black/45"
      />
      <div
        role="dialog"
        aria-label="History"
        className="np-slide relative flex h-full w-full max-w-[46rem] flex-col border-l border-line bg-canvas shadow-[var(--shadow)] sm:rounded-l-3xl"
      >
        <header className="flex h-14 shrink-0 items-center gap-2 px-5">
          <h2 className="font-display text-[20px] tracking-tight">History</h2>
          <span className="text-[12.5px] text-ink-faint">
            {revisions ? `${revisions.length} saved version${revisions.length === 1 ? "" : "s"}` : ""}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
              <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <ul className="max-h-[40%] shrink-0 overflow-y-auto border-line px-3 pb-3 sm:max-h-none sm:w-[16rem] sm:border-r">
            <li className="mb-1 rounded-xl px-3 py-2.5 text-[13px]">
              <span className="font-medium text-ink">Now</span>
              <span className="block text-[12px] text-ink-faint">{current.length.toLocaleString()} characters</span>
            </li>
            {revisions?.map((revision) => {
              const delta = revision.length - current.length;
              return (
                <li key={revision.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(revision.id)}
                    className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${
                      selected === revision.id ? "bg-accent-soft" : "hover:bg-hover"
                    }`}
                  >
                    <span className="flex items-baseline gap-2">
                      <span className="text-[13.5px] font-medium text-ink">{relativeTime(revision.createdAt)}</span>
                      <span className="text-[11.5px] text-ink-faint">
                        {new Date(revision.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                      </span>
                    </span>
                    <span className="block text-[12px] text-ink-muted">{REASONS[revision.reason] ?? revision.reason}</span>
                    <span
                      className={`block text-[11.5px] tabular-nums ${delta > 0 ? "text-accent" : "text-ink-faint"}`}
                    >
                      {delta === 0
                        ? "Same length as now"
                        : `${delta > 0 ? "+" : "−"}${Math.abs(delta).toLocaleString()} characters vs now`}
                    </span>
                  </button>
                </li>
              );
            })}
            {revisions?.length === 0 && (
              <li className="px-3 py-4 text-[13px] leading-relaxed text-ink-faint">
                No earlier versions yet. One is kept each time you come back to edit this note, and whenever a lot
                of text is removed at once.
              </li>
            )}
            {error && <li className="px-3 py-2 text-[12.5px] text-danger">{error}</li>}
          </ul>

          <div className="flex min-h-0 flex-1 flex-col">
            {selected ? (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                  {text === null ? (
                    <p className="text-[13px] text-ink-faint">Loading…</p>
                  ) : (
                    <pre className="font-sans text-[14.5px] leading-relaxed whitespace-pre-wrap text-ink">
                      {text || <span className="text-ink-faint">(empty)</span>}
                    </pre>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3 border-t border-line px-6 py-3">
                  <p className="flex-1 text-[12px] text-ink-faint">
                    Restoring keeps what&apos;s there now in history too.
                  </p>
                  <button
                    type="button"
                    disabled={text === null}
                    onClick={() => text !== null && onRestore(text)}
                    className="rounded-xl bg-accent px-4 py-2 text-[13px] font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    Restore this version
                  </button>
                </div>
              </>
            ) : (
              <p className="m-auto max-w-[18rem] px-6 text-center text-[13px] text-ink-faint">
                Pick a version to read it. Nothing changes until you restore one.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
