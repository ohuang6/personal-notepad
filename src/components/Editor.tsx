"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { countWords } from "@/lib/format";

import { useNotes, useSidebar } from "./AppShell";
import { ClientDate } from "./ClientDate";
import { HistoryPanel } from "./HistoryPanel";
import type { MarkdownEditorHandle } from "./MarkdownEditor";

/*
 * CodeMirror is 180 KB gzipped — over half of all the JavaScript on the page,
 * and until it had parsed and mounted, the note was invisible. Loading it
 * separately lets the server-rendered text show first; StaticText below stands
 * in for the few hundred milliseconds it takes to arrive.
 */
const MarkdownEditor = dynamic(() => import("./MarkdownEditor").then((m) => m.MarkdownEditor), {
  ssr: false,
});

const PLACEHOLDERS = {
  scratch: "Start typing…",
  saved: "Empty note",
  daily: "What's on your mind?",
} as const;

const AUTOSAVE_DELAY = 600;
const RETRY_DELAY = 5000;

type Status = "saved" | "dirty" | "saving" | "error" | "conflict";

/**
 * What a draft in localStorage holds: the unsaved text and the version it was
 * typed on top of. A plain string is the older format, with no version known.
 */
type Draft = { v: 2; text: string; base: string | null };

function readDraft(key: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    if (raw.startsWith('{"v":2')) return JSON.parse(raw) as Draft;
    return { v: 2, text: raw, base: null };
  } catch {
    return null;
  }
}

/** Puts a version in the note's history before the editor lets go of it. */
async function keepVersion(noteId: string, content: string, reason: "draft" | "conflict" | "restore") {
  if (!content.trim()) return true;
  const response = await fetch(`/api/notes/${noteId}/revisions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content, reason }),
  }).catch(() => null);
  return !!response?.ok;
}

export function Editor({
  noteId,
  kind,
  initialContent,
  initialUpdatedAt,
  journalDate,
  goal = null,
  trashed = false,
}: {
  noteId: string;
  kind: "scratch" | "saved" | "daily";
  initialContent: string;
  /** The version the text above is — every save says it was made on top of this. */
  initialUpdatedAt: string;
  journalDate: string | null;
  /** The goal this note is attached to, if any — the header links back to it. */
  goal?: { id: string; title: string | null } | null;
  trashed?: boolean;
}) {
  /*
   * The text this editor opened with, frozen. The parent re-renders with every
   * keystroke (the list in memory follows the typing), and the draft check
   * below must compare against what was loaded, not against itself.
   */
  const [loaded] = useState(initialContent);
  const [content, setContent] = useState(initialContent);
  const [status, setStatus] = useState<Status>("saved");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const contentRef = useRef(loaded);
  const savedRef = useRef(loaded);
  /** The server version the text on screen was built on. */
  const baseRef = useRef(initialUpdatedAt);
  /** Set when the writer chose to overwrite a newer version; the next save forces. */
  const forceRef = useRef(false);
  /** The other side of a conflict, while the writer decides. Saving waits. */
  const [conflict, setConflict] = useState<{ content: string; updatedAt: string } | null>(null);
  const conflictRef = useRef(false);
  /** An unsaved draft from earlier, made on a version that has since changed. */
  const [staleDraft, setStaleDraft] = useState<Draft | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const [editorReady, setEditorReady] = useState(false);

  const { refresh, updateContent, markSaved } = useNotes();
  const { setOpen, openSearch } = useSidebar();

  const draftKey = `np:draft:${noteId}`;
  const wordCount = countWords(content);

  /*
   * The scratchpad is a fixture of the app rather than an entry in the list: it
   * can't be pinned, moved or deleted, it isn't listed in the sidebar, and it
   * has a page of its own at /scratchpad with a title instead of a header bar.
   */
  const singleton = kind === "scratch";

  const applyContent = useCallback((value: string) => {
    contentRef.current = value;
    setContent(value);
  }, []);

  /*
   * One save at a time. Each save names the version it builds on, so a second
   * save started before the first answered would name a stale version and be
   * refused as a conflict with itself. Later calls wait their turn, then save
   * whatever is newest.
   */
  const inFlight = useRef<Promise<void> | null>(null);
  const flush = useCallback(async () => {
    while (inFlight.current) await inFlight.current;
    const run = saveNow();
    inFlight.current = run;
    try {
      await run;
    } finally {
      inFlight.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, draftKey, markSaved]);

  const saveNow = async () => {
    const value = contentRef.current;
    if (value === savedRef.current || conflictRef.current) return;

    setStatus("saving");
    try {
      const force = forceRef.current;
      const response = await fetch(`/api/notes/${noteId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: value, baseUpdatedAt: baseRef.current, force }),
        keepalive: true,
      });
      if (response.status === 409) {
        // Changed somewhere else since this text was loaded. Don't overwrite it;
        // hold both and let the writer choose. The draft stays as a backstop.
        const theirs = (await response.json()) as { content: string; updatedAt: string };
        conflictRef.current = true;
        setConflict({ content: theirs.content, updatedAt: theirs.updatedAt });
        setStatus("conflict");
        return;
      }
      if (!response.ok) throw new Error(`Save failed: ${response.status}`);
      const { updatedAt } = (await response.json()) as { updatedAt: string };

      if (force) forceRef.current = false;
      baseRef.current = updatedAt;
      savedRef.current = value;
      if (contentRef.current === value) markSaved(noteId, updatedAt);
      window.localStorage.removeItem(draftKey);
      // Only clear the indicator if nothing was typed while the request was in flight.
      setStatus(contentRef.current === value ? "saved" : "dirty");
    } catch {
      setStatus("error");
    }
  };

  /**
   * A draft in localStorage means a previous save never landed — the tab closed
   * or the network dropped. If the note hasn't changed since the draft was
   * typed, the draft is simply the latest text: use it and save. If it has
   * changed (another device, days later), a draft must not silently win —
   * ask, and keep whichever side isn't chosen in the history.
   */
  useEffect(() => {
    const draft = readDraft(draftKey);
    if (!draft) return;
    if (draft.text === loaded) {
      window.localStorage.removeItem(draftKey);
      return;
    }
    if (draft.base !== null && draft.base === initialUpdatedAt) {
      applyContent(draft.text);
      setStatus("dirty");
      if (!singleton) updateContent(noteId, draft.text);
      return;
    }
    setStaleDraft(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  async function takeDraft() {
    if (!staleDraft) return;
    // Overwrites the server's newer text — which the save keeps in history first.
    forceRef.current = true;
    applyContent(staleDraft.text);
    if (!singleton) updateContent(noteId, staleDraft.text);
    setStaleDraft(null);
    setStatus("dirty");
  }

  async function discardDraft() {
    if (!staleDraft) return;
    if (!(await keepVersion(noteId, staleDraft.text, "draft"))) {
      setNotice("Couldn't keep that draft in history — try again");
      return;
    }
    window.localStorage.removeItem(draftKey);
    setStaleDraft(null);
  }

  async function keepMine() {
    forceRef.current = true;
    conflictRef.current = false;
    setConflict(null);
    setStatus("dirty");
    await flush();
  }

  async function useTheirs() {
    if (!conflict) return;
    if (!(await keepVersion(noteId, contentRef.current, "conflict"))) {
      setNotice("Couldn't keep your version in history — try again");
      return;
    }
    baseRef.current = conflict.updatedAt;
    savedRef.current = conflict.content;
    applyContent(conflict.content);
    if (!singleton) updateContent(noteId, conflict.content);
    markSaved(noteId, conflict.updatedAt);
    window.localStorage.removeItem(draftKey);
    conflictRef.current = false;
    setConflict(null);
    setStatus("saved");
  }

  /** Restoring a past version: keep what's here now in history, then save the old text as usual. */
  async function restoreVersion(text: string) {
    if (!(await keepVersion(noteId, contentRef.current, "restore"))) {
      setNotice("Couldn't keep the current text in history — not restoring");
      return;
    }
    handleChange(text);
    setHistoryOpen(false);
  }

  useEffect(() => {
    if (content === savedRef.current) return;
    const timer = setTimeout(() => void flush(), AUTOSAVE_DELAY);
    return () => clearTimeout(timer);
  }, [content, flush]);

  useEffect(() => {
    if (status !== "error") return;
    const timer = setTimeout(() => void flush(), RETRY_DELAY);
    return () => clearTimeout(timer);
  }, [status, flush]);

  // Backstop the debounce: leaving the tab or the page saves immediately.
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

  // ⌘S just means "don't wait for the debounce". Everything autosaves anyway.
  useEffect(() => {
    function handleKeydown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key !== "s") return;
      event.preventDefault();
      void flush();
    }

    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [flush]);

  function handleChange(value: string) {
    applyContent(value);
    setStatus("dirty");
    const draft: Draft = { v: 2, text: value, base: baseRef.current };
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // A full or blocked store only loses the offline backstop, not the save.
    }
    if (!singleton) updateContent(noteId, value);
  }

  async function restoreNote() {
    const response = await fetch(`/api/notes/${noteId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restore: true }),
    });
    if (response.ok) await refresh();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/*
        * The scratchpad has no header bar: its page title is the only chrome.
        * Its save state sits in the corner of the page instead; see `SaveState`.
        *
        * A note's header carries no title either. The first line of the note
        * is the title, drawn as one just below — repeating it in a
        * bordered bar was the heaviest thing on the page. What's left is the
        * save dot, and Restore for a note in the trash.
        */}
      {!singleton && (
        <header className="flex h-12 shrink-0 items-center gap-1 px-3 sm:px-4">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className="-ml-1 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-hover hover:text-ink md:hidden"
          >
            <MenuIcon />
          </button>

          {kind === "daily" && (
            <Link
              href="/journal"
              className="-ml-1 flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
                <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Journal
            </Link>
          )}

          {goal && (
            <Link
              href={`/goals?goal=${goal.id}&view=${journalDate ? "journal" : "notes"}`}
              className="-ml-1 flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
                <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="max-w-[14rem] truncate">{goal.title || "Untitled goal"}</span>
            </Link>
          )}

          {trashed && (
            <span className="ml-1 rounded-full bg-hover px-2.5 py-1 text-[12px] text-ink-muted">
              In the trash
            </span>
          )}

          <div className="flex-1" />

          {notice && (
            <span className="px-2 text-[12px] text-danger" role="status">
              {notice}
            </span>
          )}
          <SaveState status={status} />
          <HistoryButton onClick={() => setHistoryOpen(true)} />

          {/* Pinning and deleting live in the note's menu in the sidebar; the
              page itself stays clear. A trashed note keeps its way back. */}
          {trashed && (
            <button
              type="button"
              onClick={() => void restoreNote()}
              className="rounded-md px-2.5 py-1.5 text-[13px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
            >
              Restore
            </button>
          )}
        </header>
      )}

      <div className="relative min-h-0 flex-1">
        <div className="mx-auto flex h-full w-full max-w-[44rem] flex-col px-6 sm:px-10">
          {/* Only journal entries get a dateline; a regular note is about its
              contents, not the day it happened to be started. */}
          {journalDate && (
            <p className="shrink-0 pt-4 font-display text-[15px] italic text-accent">
              <ClientDate iso={journalDate} variant="journalLong" />
            </p>
          )}

          {singleton && (
            <div className="shrink-0 pt-4 md:pt-14">
              <p className="text-[12px] font-medium tracking-[0.14em] text-accent uppercase">Whatever&apos;s in your head</p>
              <h1 className="mt-1.5 font-display text-[34px] leading-tight tracking-tight sm:text-[40px]">
                Scratchpad<span className="text-accent">.</span>
              </h1>
            </div>
          )}

          {conflict && (
            <Banner
              message="This note was changed on another device while you were editing."
              detail="Pick one to keep editing — the other is saved in History either way."
              primary={{ label: "Keep mine", onClick: () => void keepMine() }}
              secondary={{ label: "Use theirs", onClick: () => void useTheirs() }}
            />
          )}
          {staleDraft && !conflict && (
            <Banner
              message="There's unsaved text from earlier on this device, but this note has changed since."
              detail="Use it to replace what's here, or discard it — both versions stay in History."
              primary={{ label: "Use unsaved text", onClick: () => void takeDraft() }}
              secondary={{ label: "Discard", onClick: () => void discardDraft() }}
            />
          )}

          <div className={`min-h-0 flex-1 ${journalDate ? "pt-3" : singleton ? "pt-5" : "pt-4"}`}>
            {/* The stand-in is positioned against this box, not the padded one
                outside it, so the first line sits exactly where CodeMirror
                will put it. The negative margin hands the editor a strip of
                the page's padding to hang heading marks in. */}
            <div className="np-editor relative h-full">
              <MarkdownEditor
                value={content}
                onChange={handleChange}
                autoFocus
                placeholder={PLACEHOLDERS[kind]}
                onTag={(tag) => openSearch(`#${tag}`)}
                onNotice={setNotice}
                onReady={(handle) => {
                  editorRef.current = handle;
                  setEditorReady(true);
                }}
              />

              {!editorReady && content && <StaticText text={content} />}
            </div>
          </div>
        </div>

        {singleton && (
          <div className="pointer-events-none absolute right-4 top-3 flex items-center">
            {notice && (
              <span className="px-2 text-[12px] text-danger" role="status">
                {notice}
              </span>
            )}
            <SaveState status={status} />
            <span className="pointer-events-auto">
              <HistoryButton onClick={() => setHistoryOpen(true)} />
            </span>
          </div>
        )}

        {historyOpen && (
          <HistoryPanel
            noteId={noteId}
            current={content}
            onRestore={(text) => void restoreVersion(text)}
            onClose={() => setHistoryOpen(false)}
          />
        )}

        {wordCount > 0 && (
          <p className="pointer-events-none absolute bottom-3 right-4 rounded-full bg-canvas/80 px-2 py-0.5 text-[11.5px] tabular-nums text-ink-faint backdrop-blur-sm select-none">
            {wordCount === 1 ? "1 word" : `${wordCount.toLocaleString()} words`}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The note as it looks before the editor exists — same font, size and line
 * height as `.cm-content`, so the text doesn't move when CodeMirror replaces
 * it. Markdown still reads as markdown here; only the styling is missing.
 */
function StaticText({ text }: { text: string }) {
  return (
    <div
      aria-hidden
      className="np-static pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap text-ink"
    >
      {text}
    </div>
  );
}

/**
 * Saving is the normal state of things, so it isn't announced. A small dot
 * says the latest words haven't reached the server yet; it goes away on its
 * own a moment later. Only a failure gets words, because only a failure asks
 * anything of you.
 */
function SaveState({ status }: { status: Status }) {
  if (status === "conflict") {
    return (
      <span className="px-2 text-[12px] text-danger" role="status">
        Not saved · changed elsewhere
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="px-2 text-[12px] text-danger" role="status">
        Offline · kept on this device
      </span>
    );
  }

  const pending = status === "dirty" || status === "saving";
  return (
    <span
      role="status"
      aria-label={pending ? "Saving" : "Saved"}
      title={pending ? "Saving…" : "Saved"}
      className="flex h-6 w-6 items-center justify-center"
    >
      <span
        className={`h-1.5 w-1.5 rounded-full bg-ink-faint transition-opacity duration-500 ${
          pending ? "opacity-100" : "opacity-0"
        }`}
      />
    </span>
  );
}

function Banner({
  message,
  detail,
  primary,
  secondary,
}: {
  message: string;
  detail: string;
  primary: { label: string; onClick: () => void };
  secondary: { label: string; onClick: () => void };
}) {
  return (
    <div role="alert" className="np-pop mt-4 shrink-0 rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3">
      <p className="text-[13.5px] font-medium text-ink">{message}</p>
      <p className="mt-0.5 text-[12.5px] text-ink-muted">{detail}</p>
      <div className="mt-2.5 flex gap-2">
        <button
          type="button"
          onClick={primary.onClick}
          className="rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-canvas transition-opacity hover:opacity-90"
        >
          {primary.label}
        </button>
        <button
          type="button"
          onClick={secondary.onClick}
          className="rounded-lg border border-line-strong px-3 py-1.5 text-[12.5px] text-ink transition-colors hover:bg-hover"
        >
          {secondary.label}
        </button>
      </div>
    </div>
  );
}

function HistoryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="History"
      title="History"
      className="rounded-md p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
    >
      <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
        <path d="M2.8 8a5.2 5.2 0 1 0 1.5-3.7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M2.5 2.5v2.3h2.3M8 5v3.2l2 1.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
