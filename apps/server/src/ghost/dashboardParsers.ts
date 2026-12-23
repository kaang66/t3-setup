// oxlint-disable effecttsgo/global-date -- local wall-clock dates: the to-do list, the reports and EventKit all speak the Mac's local time
import type { GhostCalendarEvent, GhostHealthSummary, GhostTodo } from "@t3tools/contracts";

// Pure parsers for the dashboard, without IO.

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO-8601 in the machine's local zone with its offset, e.g. 2026-12-20T06:32:00+01:00. */
export function toLocalIso(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

export const localDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const localDate = (day: string, time = "00:00") => {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y!, m! - 1, d!, hh!, mm!);
};

/** The user's entries inside the window, without the same entry from two calendars. */
export function mergeCalendar(
  events: ReadonlyArray<GhostCalendarEvent>,
  from: Date,
  to: Date,
): GhostCalendarEvent[] {
  const seen = new Set<string>();
  return events
    .filter((e) => Date.parse(e.end) > from.getTime() && Date.parse(e.start) < to.getTime())
    .filter((e) => {
      const key = `${Date.parse(e.start)} ${e.title.normalize("NFC").trim().toLowerCase()}`;
      return !seen.has(key) && !!seen.add(key);
    })
    .toSorted((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseHealth(json: unknown): GhostHealthSummary | null {
  if (!json || typeof json !== "object") return null;
  const { exportedAt, days } = json as { exportedAt?: unknown; days?: unknown };
  if (typeof exportedAt !== "string" || !Array.isArray(days)) return null;
  const rows = days
    .filter(
      (d): d is Record<string, unknown> =>
        !!d && typeof d === "object" && /^\d{4}-\d{2}-\d{2}$/.test(String(d.day)),
    )
    .toSorted((a, b) => String(a.day).localeCompare(String(b.day)));
  const last = rows.at(-1);
  if (!last) return null;
  return {
    updatedAt: exportedAt,
    day: String(last.day),
    steps: num(last.steps),
    sleepMinutes: num(last.sleepMinutes),
    restingHeartRate: num(last.restingHeartRate),
    activeEnergyKcal: num(last.activeEnergyKcal),
    series: rows.slice(-7).map((d) => ({
      day: String(d.day),
      steps: num(d.steps),
      sleepMinutes: num(d.sleepMinutes),
    })),
  };
}

/** Reads "Nachtschicht 04:10 bis 06:32" from the report's first lines. */
export function morningTimes(
  markdown: string,
  day: string,
): { startedAt: string | null; endedAt: string | null } {
  const m = markdown
    .slice(0, 800)
    .match(/(?:Night shift|Nachtschicht) (\d{1,2}:\d{2}) ?(?:to|bis|–|-) ?(\d{1,2}:\d{2})/i);
  if (!m) return { startedAt: null, endedAt: null };
  const start = localDate(day, m[1]);
  const end = localDate(day, m[2]);
  // A shift that starts before midnight began the evening before.
  if (start > end) start.setDate(start.getDate() - 1);
  return { startedAt: toLocalIso(start), endedAt: toLocalIso(end) };
}

const TODO_LINE = /^(\s*[-*] \[)([ xX])(\] )(.+?)(?:\s*📅\s*(\d{4}-\d{2}-\d{2}))?\s*$/u;

/** The checkboxes of `To-dos.md`; an id is the text plus how often it came before. */
export function parseTodos(markdown: string): Array<GhostTodo & { readonly line: number }> {
  const seen = new Map<string, number>();
  return markdown.split("\n").flatMap((text, line) => {
    const m = TODO_LINE.exec(text.replace(/\r$/, ""));
    if (!m) return [];
    const key = `${m[5] ?? ""} ${m[4]}`;
    const before = seen.get(key) ?? 0;
    seen.set(key, before + 1);
    return [
      {
        id: `${before} ${key}`,
        title: m[4]!,
        done: m[2] !== " ",
        due: m[5] ?? null,
        note: null,
        line,
      },
    ];
  });
}

/** The same text with one checkbox set, or null when that to-do is no longer there. */
export function setTodoDone(markdown: string, id: string, done: boolean): string | null {
  const todo = parseTodos(markdown).find((entry) => entry.id === id);
  if (!todo) return null;
  const lines = markdown.split("\n");
  lines[todo.line] = lines[todo.line]!.replace(/\[[ xX]\]/, done ? "[x]" : "[ ]");
  return lines.join("\n");
}

export function addTodo(markdown: string, title: string, due: string | null): string {
  const line = `- [ ] ${title.replace(/\s+/g, " ").trim()}${due ? ` 📅 ${due}` : ""}`;
  const lines = markdown.split("\n");
  const first = parseTodos(markdown)[0]?.line;
  if (first !== undefined) lines.splice(first, 0, line);
  else lines.splice(lines.at(-1) === "" ? lines.length - 1 : lines.length, 0, line);
  return lines.join("\n");
}

export type EventKitEvent = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  calendar: string | null;
};

export const eventKitToEvent = (e: EventKitEvent): GhostCalendarEvent => ({
  id: e.id,
  title: e.title,
  start: toLocalIso(new Date(e.start)),
  end: toLocalIso(new Date(e.end)),
  allDay: e.allDay,
  location: e.location || null,
  calendarName: e.calendar,
});
