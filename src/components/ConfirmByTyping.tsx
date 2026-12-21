"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * A confirmation you can't misclick through: the button stays disabled until
 * the exact phrase is typed (GitHub's "type the repository name" pattern).
 * For things that are a real setback to lose, even when they're recoverable.
 */
export function ConfirmByTyping({
  title,
  phrase,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  /** What must be typed, exactly (surrounding spaces aside). */
  phrase: string;
  children?: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const matches = typed.trim() === phrase.trim();

  useEffect(() => {
    input.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // Don't let the sheet underneath close too.
      event.preventDefault();
      event.stopImmediatePropagation();
      onCancel();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Cancel"
        onClick={onCancel}
        className="np-fade absolute inset-0 bg-black/30 backdrop-blur-[2px] dark:bg-black/55"
      />
      <form
        role="alertdialog"
        aria-labelledby={`${id}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          if (matches) onConfirm();
        }}
        className="np-pop relative w-full max-w-[26rem] rounded-2xl border border-line bg-canvas p-5 shadow-[var(--shadow)]"
      >
        <h2 id={`${id}-title`} className="font-display text-[20px] tracking-tight">
          {title}
        </h2>
        {children && <div className="mt-2 text-[13.5px] leading-relaxed text-ink-muted">{children}</div>}

        <label htmlFor={`${id}-input`} className="mt-4 block text-[13px] text-ink-muted">
          To confirm, type <span className="font-mono text-[12.5px] font-medium text-ink select-all">{phrase}</span>
        </label>
        <input
          ref={input}
          id={`${id}-input`}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="mt-1.5 w-full rounded-lg border border-line bg-panel px-3 py-2 text-[14px] outline-none focus:border-line-strong"
        />

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-3.5 py-2 text-[13px] text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!matches}
            className="rounded-lg bg-danger px-3.5 py-2 text-[13px] font-medium text-canvas transition-opacity enabled:hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
