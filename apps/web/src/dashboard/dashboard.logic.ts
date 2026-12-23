import { GHOST_ORCHESTRATOR_PROJECT, type GhostCalendarEvent } from "@t3tools/contracts";

import { getClientSettings } from "../hooks/useSettings";
import { formatShortTimestamp } from "../timestampFormat";

const VAULT_LINK_PREFIX = "#vault:";

/** Colors a calendar can have; each name always gets the same one. The first is the plain mark. */
const CALENDAR_COLORS = 6;

export function calendarColor(calendarName: string | null): number {
  let hash = 0;
  for (const char of calendarName ?? "") hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash % CALENDAR_COLORS;
}

export function startOfDay(date: Date, dayOffset = 0): Date {
  const day = new Date(date);
  day.setDate(day.getDate() + dayOffset);
  day.setHours(0, 0, 0, 0);
  return day;
}

export function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Events of the local day, all-day ones first, the rest by start. A timed event that only runs a
 * little past midnight (a 23:59 deadline) stays on the day it starts.
 */
export function eventsOnDay(
  events: readonly GhostCalendarEvent[],
  day: Date,
): GhostCalendarEvent[] {
  const from = startOfDay(day).getTime();
  const to = startOfDay(day, 1).getTime();
  return events
    .filter((event) => {
      const start = new Date(event.start).getTime();
      const end = new Date(event.end).getTime();
      if (start >= to || (end <= from && start < from)) return false;
      return event.allDay || start >= from || Math.min(end, to) - from >= 60 * 60_000;
    })
    .toSorted(
      (a, b) =>
        Number(b.allDay) - Number(a.allDay) ||
        new Date(a.start).getTime() - new Date(b.start).getTime(),
    );
}

/** The Mac's own clock style (or the one chosen in the settings), whatever language the UI is in. */
export function formatTime(iso: string | Date): string {
  return formatShortTimestamp(new Date(iso).toISOString(), getClientSettings().timestampFormat);
}

/** A `YYYY-MM-DD` day as "Wed 23 Dec" in the UI language. */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(`${day}T12:00:00`));
}

/** Monday of the week the day is in. */
export function startOfWeek(date: Date): Date {
  return startOfDay(date, -((date.getDay() + 6) % 7));
}

export interface PlacedEvent {
  readonly event: GhostCalendarEvent;
  /** Minutes from the day's midnight, cut to the day. */
  readonly from: number;
  readonly to: number;
  /** Events that overlap share the day's width: this one takes column `lane` of `lanes`. */
  readonly lane: number;
  readonly lanes: number;
}

/** The day's timed events with a column each, so overlapping ones sit side by side. */
export function placeDay(events: readonly GhostCalendarEvent[], day: Date): PlacedEvent[] {
  const midnight = startOfDay(day).getTime();
  const spans = eventsOnDay(events, day)
    .filter((event) => !event.allDay)
    .map((event) => {
      const from = Math.max(0, (new Date(event.start).getTime() - midnight) / 60_000);
      const to = Math.min(1440, (new Date(event.end).getTime() - midnight) / 60_000);
      // A short entry still needs room for its title, also right before midnight.
      const top = Math.min(from, 1440 - 30);
      return { event, from: top, to: Math.max(to, top + 30) };
    });
  const placed: PlacedEvent[] = [];
  let group: Array<{ event: GhostCalendarEvent; from: number; to: number; lane: number }> = [];
  let groupEnd = 0;
  const flush = () => {
    const lanes = Math.max(0, ...group.map((span) => span.lane)) + 1;
    placed.push(...group.map((span) => ({ ...span, lanes })));
    group = [];
  };
  for (const span of spans) {
    if (group.length > 0 && span.from >= groupEnd) flush();
    const taken = new Set(group.filter((other) => other.to > span.from).map((other) => other.lane));
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    group.push({ ...span, lane });
    groupEnd = Math.max(groupEnd, span.to);
  }
  flush();
  return placed;
}

/**
 * Obsidian markdown to plain markdown: drops the frontmatter and turns `[[Note#Part|Label]]` and
 * `![[Note]]` into links the reader catches.
 * shortcut: a wikilink inside a code block is rewritten too, upgrade when a note needs to show one.
 */
export function vaultMarkdown(markdown: string): string {
  return markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    .replace(/!?\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g, (_, target: string, label?: string) => {
      const note = target.split("#")[0]?.trim() || target.trim();
      const href = encodeURIComponent(note).replace(/\(/g, "%28").replace(/\)/g, "%29");
      const text = (label ?? target).trim().replace(/([[\]\\])/g, "\\$1");
      return `[${text}](${VAULT_LINK_PREFIX}${href})`;
    });
}

/** The note a link made by `vaultMarkdown` points at, or null for any other link. */
export function vaultLinkTarget(href: string | null | undefined): string | null {
  if (!href?.startsWith(VAULT_LINK_PREFIX)) return null;
  try {
    return decodeURIComponent(href.slice(VAULT_LINK_PREFIX.length));
  } catch {
    return null;
  }
}

export function noteTitleFromPath(path: string): string {
  return (path.split("/").at(-1) ?? path).replace(/\.md$/i, "");
}

export type Loaded<A> = { readonly data: A } | { readonly error: string };

/** A request that never rejects, so a component can read it with `use` and show the failure. */
export function settle<A>(promise: Promise<A>): Promise<Loaded<A>> {
  return promise.then(
    (data) => ({ data }),
    (cause: unknown) => ({ error: cause instanceof Error ? cause.message : String(cause) }),
  );
}

/** Where new chats run: the app's orchestrator folder. Undefined when it is no project yet. */
export function composerProject<P extends { readonly workspaceRoot: string }>(
  projects: ReadonlyArray<P>,
): P | undefined {
  // The browser does not know the home folder, so the path is matched from "~" on.
  const ghostFolder = GHOST_ORCHESTRATOR_PROJECT.slice(1);
  return projects.find((project) =>
    project.workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "").endsWith(ghostFolder),
  );
}
