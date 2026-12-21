"use client";

import { useEffect, useRef, useState } from "react";

/*
 * Theme and accent, per device. Stored in localStorage and applied as
 * data-theme / data-accent on <html>; the inline script in app/layout.tsx
 * applies them again before first paint on the next load.
 */
const THEME_KEY = "np:theme";
const ACCENT_KEY = "np:accent";

type Theme = "system" | "light" | "dark";

/** Keep in step with the [data-accent] rules in globals.css. */
export const ACCENTS = [
  { id: "ink", label: "Ink", light: "#4a55c9", dark: "#9098ff" },
  { id: "ember", label: "Ember", light: "#d2493b", dark: "#ef6f5f" },
  { id: "moss", label: "Moss", light: "#4c7a36", dark: "#91c46f" },
  { id: "ocean", label: "Ocean", light: "#1d7487", dark: "#5cc3d6" },
  { id: "plum", label: "Plum", light: "#983d7a", dark: "#e283c3" },
  { id: "amber", label: "Amber", light: "#b06f12", dark: "#eaae45" },
] as const;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Still applied for this visit.
  }
}

export function AppearanceButton() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>("system");
  const [accent, setAccent] = useState<string>("ink");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const storedTheme = read(THEME_KEY);
    if (storedTheme === "light" || storedTheme === "dark") setTheme(storedTheme);
    const storedAccent = read(ACCENT_KEY);
    if (storedAccent && ACCENTS.some((option) => option.id === storedAccent)) setAccent(storedAccent);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function chooseTheme(next: Theme) {
    setTheme(next);
    const html = document.documentElement;
    if (next === "system") delete html.dataset.theme;
    else html.dataset.theme = next;
    write(THEME_KEY, next === "system" ? null : next);
  }

  function chooseAccent(next: string) {
    setAccent(next);
    const html = document.documentElement;
    if (next === "ink") delete html.dataset.accent;
    else html.dataset.accent = next;
    write(ACCENT_KEY, next === "ink" ? null : next);
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-label="Appearance"
        aria-expanded={open}
        title="Appearance"
        className="rounded-lg p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />
        </svg>
      </button>

      {open && (
        <div className="np-pop absolute bottom-full left-0 z-50 mb-2 w-[232px] rounded-2xl border border-line bg-canvas p-3 shadow-[var(--shadow)]">
          <p className="px-0.5 pb-2 text-[11px] font-medium tracking-[0.08em] text-ink-faint uppercase">Theme</p>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-panel p-1">
            {(["system", "light", "dark"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => chooseTheme(option)}
                className={`rounded-lg py-1.5 text-[12.5px] capitalize transition-colors ${
                  theme === option ? "bg-canvas text-ink shadow-sm" : "text-ink-muted hover:text-ink"
                }`}
              >
                {option === "system" ? "Auto" : option}
              </button>
            ))}
          </div>

          <p className="px-0.5 pt-3.5 pb-2 text-[11px] font-medium tracking-[0.08em] text-ink-faint uppercase">Accent</p>
          <div className="grid grid-cols-6 gap-1.5">
            {ACCENTS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => chooseAccent(option.id)}
                aria-label={option.label}
                aria-pressed={accent === option.id}
                title={option.label}
                className={`flex aspect-square items-center justify-center rounded-full transition-transform hover:scale-110 ${
                  accent === option.id ? "ring-2 ring-ink/70 ring-offset-2 ring-offset-canvas" : ""
                }`}
                style={{ background: `linear-gradient(135deg, ${option.light} 50%, ${option.dark} 50%)` }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
