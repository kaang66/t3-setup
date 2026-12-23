import { describe, expect, it } from "vite-plus/test";

import {
  calendarColor,
  composerProject,
  eventsOnDay,
  placeDay,
  startOfWeek,
  vaultLinkTarget,
  vaultMarkdown,
} from "./dashboard.logic";
import type { GhostCalendarEvent } from "@t3tools/contracts";

const event = (id: string, start: Date, end: Date, allDay = false): GhostCalendarEvent => ({
  id,
  title: id,
  start: start.toISOString(),
  end: end.toISOString(),
  allDay,
  location: null,
  calendarName: null,
});

describe("eventsOnDay", () => {
  it("keeps the day's events, all-day first, and drops an all-day event that ended at midnight", () => {
    const day = new Date(2026, 11, 21);
    const events = [
      event("late", new Date(2026, 11, 21, 20), new Date(2026, 11, 21, 21)),
      event("early", new Date(2026, 11, 21, 8), new Date(2026, 11, 21, 9)),
      event("whole", new Date(2026, 11, 21), new Date(2026, 11, 22), true),
      event("yesterday", new Date(2026, 11, 20), new Date(2026, 11, 21), true),
      event("overnight", new Date(2026, 11, 20, 23), new Date(2026, 11, 21, 1)),
      event("tomorrow", new Date(2026, 11, 22, 8), new Date(2026, 11, 22, 9)),
    ];
    expect(eventsOnDay(events, day).map((entry) => entry.id)).toEqual([
      "whole",
      "overnight",
      "early",
      "late",
    ]);
  });
});

describe("calendarColor", () => {
  it("gives a calendar the same color every time", () => {
    expect(calendarColor("Work")).toBe(calendarColor("Work"));
    expect(calendarColor("Work")).not.toBe(calendarColor("Home"));
    expect(calendarColor(null)).toBe(0);
  });
});

describe("vaultMarkdown", () => {
  it("turns wikilinks into links the reader can resolve and drops frontmatter", () => {
    const text = vaultMarkdown(
      "---\ntags: [a]\n---\nSee [[Plan (alt)#Teil|den Plan]] and ![[Übungsblatt 9]].",
    );
    expect(text).toBe(
      "See [den Plan](#vault:Plan%20%28alt%29) and [Übungsblatt 9](#vault:%C3%9Cbungsblatt%209).",
    );
    expect(vaultLinkTarget("#vault:Plan%20%28alt%29")).toBe("Plan (alt)");
    expect(vaultLinkTarget("#heading")).toBeNull();
  });
});

describe("placeDay", () => {
  it("puts overlapping events side by side and gives a lone one the full width", () => {
    const at = (hour: number, minute = 0) => new Date(2026, 11, 21, hour, minute);
    const placed = placeDay(
      [
        event("a", at(9), at(11)),
        event("b", at(10), at(12)),
        event("c", at(11, 30), at(12, 30)),
        event("alone", at(15), at(15, 10)),
        event("deadline", at(23, 59), new Date(2026, 11, 22, 0, 59)),
        event("yesterday's deadline", new Date(2026, 11, 20, 23, 59), at(0, 59)),
        event("whole", new Date(2026, 11, 21), new Date(2026, 11, 22), true),
      ],
      at(0),
    );
    expect(placed.map((p) => [p.event.id, p.lane, p.lanes, p.from, p.to])).toEqual([
      ["a", 0, 2, 540, 660],
      ["b", 1, 2, 600, 720],
      ["c", 0, 2, 690, 750],
      ["alone", 0, 1, 900, 930],
      ["deadline", 0, 1, 1410, 1440],
    ]);
  });
});

describe("startOfWeek", () => {
  it("is the Monday before, also for a Sunday", () => {
    expect(startOfWeek(new Date(2026, 11, 27, 18)).getDate()).toBe(21);
    expect(startOfWeek(new Date(2026, 11, 21)).getDate()).toBe(21);
  });
});

describe("composerProject", () => {
  const other = { id: "a", workspaceRoot: "/Users/k/Code/shop" };
  const ghost = { id: "b", workspaceRoot: "/Users/k/Code/Assistant/" };

  it("is the assistant's folder", () => {
    expect(composerProject([other, ghost])).toBe(ghost);
  });

  it("leaves the assistant's folder to be added when no project covers it", () => {
    expect(composerProject([])).toBeUndefined();
    expect(composerProject([other])).toBeUndefined();
  });
});
