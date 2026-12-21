"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { buildBackupFiles, type BackupFile, type BackupPayload } from "@/lib/backup-files";
import { localDateKey, relativeTime } from "@/lib/format";
import { createZip } from "@/lib/zip";

export const LAST_BACKUP_KEY = "np:last-backup";

/** How long before the sidebar starts nudging for a fresh backup. */
export const BACKUP_STALE_MS = 7 * 24 * 60 * 60 * 1000;

type DirectoryHandle = {
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<DirectoryHandle>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<{ createWritable: () => Promise<{ write: (data: BlobPart) => Promise<void>; close: () => Promise<void> }> }>;
};

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite"; id?: string }) => Promise<DirectoryHandle>;
  }
}

export function readLastBackup(): string | null {
  try {
    return window.localStorage.getItem(LAST_BACKUP_KEY);
  } catch {
    return null;
  }
}

/**
 * Everything, gathered in the browser: the export (every row, trash included)
 * and then each image fetched on its own — a response from Vercel can't carry
 * more than 4.5 MB, so the pictures can't ride along in one payload.
 *
 * Read-only from end to end. Nothing here writes to the server.
 */
async function gather(onStep: (step: string) => void): Promise<{ root: string; files: BackupFile[]; summary: string }> {
  onStep("Gathering notes…");
  const response = await fetch("/api/export", { cache: "no-store" });
  if (!response.ok) throw new Error("Couldn't read your notes from the server");
  const payload = (await response.json()) as BackupPayload;

  const bytes = new Map<string, Uint8Array>();
  let done = 0;
  const queue = [...payload.images];
  async function worker() {
    for (let image = queue.shift(); image; image = queue.shift()) {
      const result = await fetch(`/api/images/${image.id}`).catch(() => null);
      if (result?.ok) bytes.set(image.id, new Uint8Array(await result.arrayBuffer()));
      done += 1;
      onStep(`Copying images… ${done}/${payload.images.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);

  const root = `notepad-backup-${localDateKey()}`;
  const files = buildBackupFiles(payload, bytes, root);
  const missing = payload.images.length - bytes.size;
  const summary =
    `${plural(payload.notes.length, "note")}, ${plural(payload.goals?.length ?? 0, "goal")}, ${plural(bytes.size, "image")}` +
    (missing ? ` — ${missing} image${missing === 1 ? "" : "s"} couldn't be fetched` : "");
  return { root, files, summary };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function writeToFolder(target: DirectoryHandle, files: BackupFile[], onStep: (step: string) => void) {
  const dirs = new Map<string, DirectoryHandle>([["", target]]);
  async function dirFor(parts: string[]): Promise<DirectoryHandle> {
    const key = parts.join("/");
    const cached = dirs.get(key);
    if (cached) return cached;
    const parent = await dirFor(parts.slice(0, -1));
    const handle = await parent.getDirectoryHandle(parts[parts.length - 1], { create: true });
    dirs.set(key, handle);
    return handle;
  }

  let written = 0;
  for (const file of files) {
    const parts = file.path.split("/");
    const dir = await dirFor(parts.slice(0, -1));
    const handle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const stream = await handle.createWritable();
    await stream.write(file.data as BlobPart);
    await stream.close();
    written += 1;
    if (written % 10 === 0) onStep(`Writing files… ${written}/${files.length}`);
  }
}

export function BackupDialog({ onClose, onDone }: { onClose: () => void; onDone: (iso: string) => void }) {
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [canPickFolder, setCanPickFolder] = useState(false);

  useEffect(() => {
    setLast(readLastBackup());
    setCanPickFolder(typeof window.showDirectoryPicker === "function");
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !step) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, step]);

  function finish(message: string) {
    const now = new Date().toISOString();
    try {
      window.localStorage.setItem(LAST_BACKUP_KEY, now);
    } catch {
      // Remembering the time is a nicety; the backup itself is done.
    }
    setLast(now);
    onDone(now);
    setResult(message);
  }

  async function run(mode: "zip" | "folder") {
    setError(null);
    setResult(null);
    try {
      // Ask for the folder first, while the click still counts as a user gesture.
      const target = mode === "folder" ? await window.showDirectoryPicker!({ mode: "readwrite", id: "notepad-backup" }) : null;

      const { root, files, summary } = await gather(setStep);

      if (target) {
        await writeToFolder(target, files, setStep);
        finish(`Saved ${root}/ — ${summary}.`);
      } else {
        setStep("Packing…");
        const zip = createZip(files);
        saveBlob(new Blob([zip as BlobPart], { type: "application/zip" }), `${root}.zip`);
        finish(`Downloaded ${root}.zip (${(zip.length / 1024 / 1024).toFixed(1)} MB) — ${summary}.`);
      }
    } catch (caught) {
      // Closing the folder picker isn't an error worth reporting.
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(caught instanceof Error ? caught.message : "The backup didn't finish");
    } finally {
      setStep(null);
    }
  }

  // Portalled: the sidebar it's opened from is transformed, which would
  // otherwise make it the containing block of this fixed overlay.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        onClick={() => !step && onClose()}
        className="np-fade absolute inset-0 bg-black/25 backdrop-blur-[2px] dark:bg-black/50"
      />
      <div
        role="dialog"
        aria-label="Back up"
        className="np-pop relative w-full max-w-[26rem] rounded-3xl border border-line bg-canvas p-6 shadow-[var(--shadow)]"
      >
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <BackupIcon className="h-5 w-5" />
        </div>
        <h2 className="font-display text-[24px] leading-tight tracking-tight">Back up everything</h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-muted">
          One folder with every note, journal entry, goal and image as plain markdown files — organised the way
          they are here — plus a <code className="text-[12px]">notes.json</code> with every row for a restore.
          Nothing on the server is changed.
        </p>

        <p className="mt-3 text-[12.5px] text-ink-faint" suppressHydrationWarning>
          {last ? `Last backup on this device: ${relativeTime(last)}` : "No backup taken on this device yet."}
        </p>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            disabled={!!step}
            onClick={() => void run("zip")}
            className="rounded-xl bg-ink px-4 py-2.5 text-[13.5px] font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {step ?? "Download as .zip"}
          </button>
          {canPickFolder && (
            <button
              type="button"
              disabled={!!step}
              onClick={() => void run("folder")}
              className="rounded-xl border border-line-strong px-4 py-2.5 text-[13.5px] text-ink transition-colors hover:bg-hover disabled:opacity-50"
            >
              Save straight into a folder…
            </button>
          )}
        </div>

        {result && (
          <p className="mt-4 rounded-xl bg-accent-soft px-3 py-2.5 text-[12.5px] leading-relaxed text-ink" role="status">
            {result}
          </p>
        )}
        {error && (
          <p className="mt-4 text-[12.5px] text-danger" role="alert">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={onClose}
          disabled={!!step}
          className="absolute top-4 right-4 rounded-full p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
          aria-label="Close"
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
            <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function BackupIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <path d="M2.5 9.5v2.5A1.5 1.5 0 0 0 4 13.5h8a1.5 1.5 0 0 0 1.5-1.5V9.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M8 2.5v7.5M5 7l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
