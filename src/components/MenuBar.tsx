"use client";

import { useSidebar } from "./AppShell";

/**
 * The scratchpad's only chrome: the menu button a phone needs to reach the
 * sidebar. On a wider screen the sidebar is always there and this is empty.
 */
export function MenuBar() {
  const { setOpen } = useSidebar();
  return (
    <header className="flex h-12 shrink-0 items-center px-3 md:hidden">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        className="-ml-1 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-hover hover:text-ink"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </header>
  );
}
