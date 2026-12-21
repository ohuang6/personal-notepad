"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { countWords, localDateKey, plainLine, shiftDateKey } from "@/lib/format";
import { groupJournal, MONTH_NAMES } from "@/lib/journal";

import { useNotes, useSidebar, type NoteSummary } from "./AppShell";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { PinIcon } from "./PinIcon";
import { DotsIcon } from "./SidebarRows";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type MenuState = { items: MenuItem[]; x: number; y: number };

/** A date key's weekday, computed on the key itself so no timezone can shift it. */
function weekdayOf(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** The first line with words as a headline, the next few as a preview. */
function preview(content: string): { headline: string; body: string } {
  const lines = content.split("\n").map(plainLine).filter(Boolean);
  return { headline: lines[0] ?? "", body: lines.slice(1, 6).join(" · ") };
}

/**
 * The journal as a page of its own: a year of days at a glance, then every
 * entry, newest first, filed under its month. Drawn from the notes already in
 * memory, so it opens instantly; an entry opens the same way a note does.
 */
export function JournalPage() {
  const { notes, openNote, openToday, refresh } = useNotes();
  const { setOpen } = useSidebar();
  const [today, setToday] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setToday(localDateKey()), []);
  useEffect(() => {
    document.title = "Journal · Owen";
  }, []);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [error]);

  const entries = useMemo(
    () => notes.filter((note) => note.kind === "daily" && note.deletedAt === null && note.journalDate),
    [notes],
  );
  const byDate = useMemo(() => new Map(entries.map((entry) => [entry.journalDate!, entry])), [entries]);

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return entries;
    return entries.filter((entry) => {
      const text = `${entry.title ?? ""}\n${entry.content}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [entries, query]);

  const months = useMemo(() => groupJournal(filtered).flatMap((year) => year.months), [filtered]);

  const stats = useMemo(() => {
    if (!today) return null;
    // A streak survives until the end of today: yesterday's entry still counts.
    let streak = 0;
    let day = byDate.has(today) ? today : shiftDateKey(today, -1);
    while (byDate.has(day)) {
      streak += 1;
      day = shiftDateKey(day, -1);
    }
    const month = today.slice(0, 7);
    const words = entries
      .filter((entry) => entry.journalDate!.startsWith(month))
      .reduce((sum, entry) => sum + countWords(entry.content), 0);
    return { streak, words };
  }, [today, byDate, entries]);

  async function act(request: Promise<Response>, failure: string) {
    const response = await request.catch(() => null);
    if (!response?.ok) {
      const data = (await response?.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? failure);
      return;
    }
    await refresh();
  }

  function patch(id: string, body: Record<string, unknown>) {
    return fetch(`/api/notes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function menuItems(entry: NoteSummary): MenuItem[] {
    const pinned = entry.pinnedAt !== null;
    return [
      { label: "Open", onSelect: () => openNote(entry.id) },
      {
        label: pinned ? "Unpin" : "Pin",
        onSelect: () => void act(patch(entry.id, { pinned: !pinned }), "Couldn't change the pin"),
      },
      {
        label: "Move to Notes",
        onSelect: () => void act(patch(entry.id, { move: "notes" }), "Couldn't move that entry"),
      },
      {
        label: "Move to trash",
        danger: true,
        separated: true,
        onSelect: () =>
          void act(fetch(`/api/notes/${entry.id}`, { method: "DELETE" }), "Couldn't move that entry to the trash"),
      },
    ];
  }

  const wroteToday = today ? byDate.has(today) : false;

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
          onClick={() => void openToday()}
          className="flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-medium text-canvas shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98]"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          {wroteToday ? "Today's entry" : "Write today"}
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[52rem] px-5 pb-24 sm:px-10">
          <div className="pt-4 pb-7 sm:pt-8">
            <p className="text-[12px] font-medium tracking-[0.14em] text-accent uppercase">Day by day</p>
            <h1 className="mt-2 font-display text-[40px] leading-[1.05] tracking-tight sm:text-[52px]">Journal</h1>
            <p className="mt-3 text-[15px] text-ink-muted" suppressHydrationWarning>
              {entries.length} {entries.length === 1 ? "entry" : "entries"}
              {stats && stats.streak > 1 && ` · ${stats.streak}-day streak`}
              {stats && stats.words > 0 && ` · ${stats.words.toLocaleString()} words this month`}
            </p>
          </div>

          {today && <YearGrid today={today} byDate={byDate} onOpen={openNote} />}

          <div className="mt-8 mb-6 flex items-center gap-2 rounded-xl border border-line bg-panel/60 px-3.5 focus-within:border-line-strong">
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-ink-faint" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
              <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search the journal"
              className="h-10 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-faint"
            />
            {query && (
              <span className="text-[12px] tabular-nums text-ink-faint">
                {filtered.length} {filtered.length === 1 ? "match" : "matches"}
              </span>
            )}
          </div>

          {entries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
              <p className="text-[14px] text-ink-muted">One entry a day, filed by itself. Start with today.</p>
            </div>
          ) : months.length === 0 ? (
            <p className="py-10 text-center text-[14px] text-ink-faint">Nothing in the journal matches that.</p>
          ) : (
            <div className="space-y-10">
              {months.map((month) => (
                <section key={month.key}>
                  <h2 className="sticky top-0 z-10 -mx-2 mb-2 flex items-baseline gap-2 bg-canvas/90 px-2 py-2 backdrop-blur-sm">
                    <span className="font-display text-[22px] tracking-tight">{month.name}</span>
                    <span className="text-[13px] text-ink-faint">{month.key.slice(0, 4)}</span>
                    <span className="flex-1" />
                    <span className="text-[12px] tabular-nums text-ink-faint">{month.entries.length}</span>
                  </h2>
                  <ul className="divide-y divide-line">
                    {month.entries.map((entry) => (
                      <li key={entry.id}>
                        <EntryRow
                          entry={entry}
                          isToday={entry.journalDate === today}
                          onOpen={() => openNote(entry.id)}
                          onMenu={(x, y) => setMenu({ items: menuItems(entry), x, y })}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      {menu && (
        <ContextMenu
          key={`${menu.x}:${menu.y}`}
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function EntryRow({
  entry,
  isToday,
  onOpen,
  onMenu,
}: {
  entry: NoteSummary;
  isToday: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const key = entry.journalDate!;
  const { headline, body } = preview(entry.content);
  const title = entry.title ?? headline;
  const words = countWords(entry.content);

  return (
    <div className="group relative">
      <a
        href={`/n/${entry.id}`}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onOpen();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          onMenu(event.clientX, event.clientY);
        }}
        className="-mx-3 flex gap-5 rounded-xl px-3 py-4 transition-colors hover:bg-hover"
      >
        <div className="w-12 shrink-0 text-center">
          <div className={`font-display text-[28px] leading-none ${isToday ? "text-accent" : ""}`}>
            {Number(key.slice(8, 10))}
          </div>
          <div className="mt-1 text-[11px] font-medium tracking-[0.08em] text-ink-faint uppercase">
            {isToday ? "Today" : WEEKDAYS[weekdayOf(key)].slice(0, 3)}
          </div>
        </div>
        <div className="min-w-0 flex-1 pr-8">
          <p className="flex items-center gap-1.5 truncate text-[15px] font-medium text-ink">
            {entry.pinnedAt && <PinIcon className="h-3 w-3 shrink-0 text-accent" />}
            <span className="truncate">{title || <span className="text-ink-faint">Empty entry</span>}</span>
          </p>
          {body && <p className="mt-1 line-clamp-2 text-[13.5px] leading-relaxed text-ink-muted">{body}</p>}
          <p className="mt-1.5 text-[11.5px] tabular-nums text-ink-faint">
            {words.toLocaleString()} {words === 1 ? "word" : "words"}
          </p>
        </div>
      </a>
      <button
        type="button"
        aria-label="Entry actions"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          onMenu(rect.left, rect.bottom + 4);
        }}
        className="absolute top-4 right-0 rounded-md p-1 text-ink-faint transition-opacity hover:bg-hover hover:text-ink focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
      >
        <DotsIcon />
      </button>
    </div>
  );
}

/**
 * The last year as a grid of days, a column per week, darker for longer
 * entries. Clicking a written day opens it.
 */
function YearGrid({
  today,
  byDate,
  onOpen,
}: {
  today: string;
  byDate: Map<string, NoteSummary>;
  onOpen: (id: string) => void;
}) {
  const weeks = useMemo(() => {
    // End on the Saturday of this week, start 52 weeks before that Sunday.
    const end = shiftDateKey(today, 6 - weekdayOf(today));
    const start = shiftDateKey(end, -(53 * 7) + 1);
    const result: string[][] = [];
    for (let day = start; day <= end; day = shiftDateKey(day, 1)) {
      if (weekdayOf(day) === 0) result.push([]);
      result.at(-1)!.push(day);
    }
    return result;
  }, [today]);

  function level(key: string): number {
    const entry = byDate.get(key);
    if (!entry) return 0;
    const words = countWords(entry.content);
    return words === 0 ? 1 : words < 100 ? 2 : words < 300 ? 3 : 4;
  }

  // Recent weeks matter most: on a narrow screen, start scrolled to today.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, []);

  const SHADES = ["var(--hover)", "color-mix(in srgb, var(--accent) 18%, transparent)", "color-mix(in srgb, var(--accent) 38%, transparent)", "color-mix(in srgb, var(--accent) 65%, transparent)", "var(--accent)"];

  return (
    <div ref={scroller} className="overflow-x-auto rounded-2xl border border-line p-4 sm:p-5">
      <div className="flex w-max gap-[3px]">
        {weeks.map((week) => (
          <div key={week[0]} className="flex flex-col gap-[3px]">
            <div className="h-4 text-[10.5px] whitespace-nowrap text-ink-faint">
              {week.find((day) => day.endsWith("-01"))
                ? MONTH_NAMES[Number(week.find((day) => day.endsWith("-01"))!.slice(5, 7)) - 1].slice(0, 3)
                : ""}
            </div>
            {week.map((day) => {
              const entry = byDate.get(day);
              const future = day > today;
              return (
                <button
                  key={day}
                  type="button"
                  disabled={!entry}
                  onClick={() => entry && onOpen(entry.id)}
                  title={entry ? `${day} · ${countWords(entry.content)} words` : day}
                  className={`h-[10px] w-[10px] rounded-[2.5px] transition-transform enabled:hover:scale-125 ${
                    day === today ? "ring-1 ring-accent ring-offset-1 ring-offset-canvas" : ""
                  } ${future ? "opacity-0" : ""}`}
                  style={{ backgroundColor: SHADES[level(day)] }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-ink-faint">
        Less
        {SHADES.map((shade) => (
          <span key={shade} className="h-[9px] w-[9px] rounded-[2px]" style={{ backgroundColor: shade }} />
        ))}
        More
      </div>
    </div>
  );
}
