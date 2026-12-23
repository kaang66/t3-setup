// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- fixtures on disk and fixed local dates
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DEFAULT_SERVER_SETTINGS, type GhostCalendarEvent } from "@t3tools/contracts";

import {
  addTodo,
  mergeCalendar,
  morningTimes,
  parseHealth,
  parseTodos,
} from "./dashboardParsers.ts";
import { ghostHelper } from "./home.ts";
import { checkLookCss, lookTokens, readLook } from "./look.ts";
import { makeNotesSearch } from "./notesSearch.ts";
import { bundleName, writeAssistantFolder } from "./setup.ts";
import { ghostPaths, makeDashboard } from "./sources.ts";
import { listVaultDir, makeVaultIndex, normalizeVaultPath, resolveInVault } from "./vault.ts";

const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ghost-dashboard-"));
afterEach(() => vi.useRealTimers());
afterAll(() => NodeFS.rmSync(temp, { recursive: true, force: true }));

const write = (relative: string, text: string) => {
  const full = NodePath.join(temp, relative);
  NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
  NodeFS.writeFileSync(full, text);
};

write("vault/A/Alpha.md", "Alpha links [[Beta]] and pizza.");
write("vault/B/Beta.md", "# Beta\nBeta text about pizza and pasta.");
write("vault/B/Gamma.md", "Gamma links [[B/Beta|the beta]].");
write("vault/.obsidian/hidden.md", "pizza");
write("outside/secret.md", "never");
write("Locked/x.md", "never");
NodeFS.symlinkSync(NodePath.join(temp, "outside"), NodePath.join(temp, "vault/escape"));
NodeFS.symlinkSync(NodePath.join(temp, "Locked"), NodePath.join(temp, "vault/locked-link"));
const vault = {
  root: NodePath.join(temp, "vault"),
  forbidden: [NodePath.join(temp, "Locked")],
};

const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: { reason?: string }) => error.reason,
  );

describe("vault access", () => {
  it("rejects paths that leave the vault or show hidden folders", () => {
    expect(normalizeVaultPath("")).toBe("");
    expect(normalizeVaultPath("A//./Alpha.md")).toBe("A/Alpha.md");
    for (const bad of ["../x.md", "A/../../x.md", "/etc/passwd", "~/Locked/x.md", "a\\..\\b"]) {
      expect(() => normalizeVaultPath(bad)).toThrow();
    }
    expect(() => normalizeVaultPath(".obsidian/hidden.md")).toThrow(/Hidden/);
  });

  it("rejects symlinks out of the vault and into a forbidden folder", async () => {
    expect(await reason(resolveInVault(vault, "escape/secret.md"))).toBe("outside_vault");
    expect(await reason(resolveInVault(vault, "locked-link/x.md"))).toBe("outside_vault");
    expect(await reason(resolveInVault(vault, "A/Alpha.md"))).toBe("ok");
  });

  it("lists, reads with backlinks and searches with a limit", async () => {
    const root = await listVaultDir(vault, "");
    // Symlinked folders are left out of listings.
    expect(root.dirs).toEqual(["A", "B"]);
    const index = makeVaultIndex(vault);
    const beta = await index.read("B/Beta.md");
    expect(beta.backlinks).toEqual(["A/Alpha.md", "B/Gamma.md"]);
    expect(await reason(index.read("escape/secret.md"))).toBe("outside_vault");
    expect(await reason(index.read("A"))).toBe("not_a_note");
    expect(await index.search("pizza", 1)).toHaveLength(1);
    expect((await index.search("pizza", 50)).map((h) => h.path).toSorted()).toEqual([
      "A/Alpha.md",
      "B/Beta.md",
    ]);
    expect((await index.recent(12)).length).toBe(3);
  });
});

describe("calendar, health and morning", () => {
  it("shows an entry two calendars share only once", () => {
    const event = (id: string, title: string, start: string, end: string): GhostCalendarEvent => ({
      id,
      title,
      start,
      end,
      allDay: false,
      location: null,
      calendarName: id,
    });
    const merged = mergeCalendar(
      [
        event("work", "Dentist", "2026-12-21T10:00:00Z", "2026-12-21T11:00:00Z"),
        event("home", "dentist ", "2026-12-21T10:00:00Z", "2026-12-21T11:00:00Z"),
        event("early", "Run", "2026-12-21T06:00:00Z", "2026-12-21T07:00:00Z"),
        event("past", "Old", "2026-12-01T06:00:00Z", "2026-12-01T07:00:00Z"),
      ],
      new Date("2026-12-20T00:00:00Z"),
      new Date("2026-12-27T00:00:00Z"),
    );
    expect(merged.map((e) => e.id)).toEqual(["early", "work"]);
  });

  it("reads the health export", () => {
    expect(parseHealth({})).toBeNull();
    const days = Array.from({ length: 9 }, (_, i) => ({
      day: `2026-12-${String(12 + i).padStart(2, "0")}`,
      steps: 1000 + i,
      sleepMinutes: null,
    }));
    const health = parseHealth({ version: 1, exportedAt: "2026-12-21T07:00:00+01:00", days });
    expect(health?.day).toBe("2026-12-20");
    expect(health?.steps).toBe(1008);
    expect(health?.restingHeartRate).toBeNull();
    expect(health?.series).toHaveLength(7);
  });

  it("reads the shift times, also across midnight", () => {
    expect(morningTimes("**Night shift 04:10 to 06:32**", "2026-12-20").startedAt).toMatch(
      /^2026-12-20T04:10:00[+-]\d\d:\d\d$/,
    );
    expect(morningTimes("Nachtschicht 23:50 bis 06:32", "2026-12-20").startedAt).toMatch(
      /^2026-12-19T23:50/,
    );
    expect(morningTimes("no header", "2026-12-20").endedAt).toBeNull();
  });
});

const OFF = { report: false, calendar: false, health: false };

describe("snapshot", () => {
  it("shows the report, notes and to-dos of the folder and leaves out what is switched off", async () => {
    write("home/Assistant/Reports/2026-12-20.md", "Night shift 04:10 to 06:32\n\nAll quiet.");
    write("home/Assistant/To-dos.md", "# To-dos\n\n- [ ] Water the plants\n");
    const paths = ghostPaths("", NodePath.join(temp, "home"));
    const snapshot = await makeDashboard(paths, { ...OFF, report: true }).snapshot();
    expect(snapshot.morning?.markdown).toContain("All quiet.");
    expect(snapshot.todos.map((t) => t.title)).toEqual(["Water the plants"]);
    expect(snapshot.sources.map((s) => s.id)).not.toContain("health");
    expect(snapshot.sources.map((s) => s.id)).not.toContain("calendar");

    const without = await makeDashboard(paths, OFF).snapshot();
    expect(without.morning).toBeNull();
  });

  it("says why a source it should have is missing", async () => {
    const paths = ghostPaths("", NodePath.join(temp, "empty"));
    const { sources } = await makeDashboard(paths, {
      ...OFF,
      report: true,
      health: true,
    }).snapshot();
    expect(sources.find((s) => s.id === "health")?.state).toBe("missing");
    expect(sources.every((s) => s.state === "ok" || s.detail)).toBe(true);
  });

  it("ticks and adds to-dos in the user's own file without touching the rest", async () => {
    write("todo/Assistant/To-dos.md", "Intro\n\n- [ ] Same\n- [ ] Same\n\nOutro\n");
    const dashboard = makeDashboard(ghostPaths("", NodePath.join(temp, "todo")), OFF);
    const second = (await dashboard.snapshot()).todos[1]!;
    await dashboard.todoToggle(second.id, true);
    await dashboard.todoAdd("New one", "2026-12-24");
    expect(NodeFS.readFileSync(NodePath.join(temp, "todo/Assistant/To-dos.md"), "utf8")).toBe(
      "Intro\n\n- [ ] New one 📅 2026-12-24\n- [ ] Same\n- [x] Same\n\nOutro\n",
    );
  });

  it("reads back the to-do it writes", () => {
    expect(parseTodos(addTodo("", "a\nb", "2026-01-02"))).toMatchObject([
      { title: "a b", due: "2026-01-02", done: false },
    ]);
  });
});

describe("own look", () => {
  const colors = {
    background: "#101418",
    surface: "#181d22",
    sidebar: "#0c0f12",
    text: "#f2f2f0",
    quietText: "#a8adb2",
    accent: "#e0b050",
    accentText: "#101010",
    message: "#20262c",
  };

  it("takes only checked values and names what fails", () => {
    const good = lookTokens(
      JSON.stringify({ name: "Night road", colors, stagePosition: "60% 40%" }),
    );
    expect(good.problems).toEqual([]);
    expect(good.tokens["--own-accent"]).toBe("#e0b050");

    const bad = lookTokens(
      JSON.stringify({
        colors: { ...colors, accent: "red;} body{display:none", quietText: "#20252a" },
        stagePosition: "1px; color: red",
      }),
    );
    expect(Object.values(bad.tokens).join()).not.toMatch(/red|1px/);
    expect(bad.problems.join("\n")).toMatch(/colors\.accent must[^]*quietText on[^]*stagePosition/);
  });

  it("refuses rules that load something or leave the look's own selector", () => {
    expect(checkLookCss('[data-app-sidebar] { content: "}"; }')).toBeNull();
    for (const css of [
      "@import 'x';",
      "a { background: url(https://example.com/x.png) }",
      "} body { color: red",
      "a { color: red",
      'a { content: "',
      "/* open",
    ])
      expect([css, checkLookCss(css)]).not.toEqual([css, null]);
  });

  it("ships a finished look that passes its own checks", async () => {
    const look = await readLook(ghostHelper("ready-look"));
    expect(look?.problems).toEqual([]);
    for (const [, name] of look!.css.matchAll(/var\(--look-(extra-[a-z-]+)\)/g))
      expect(look!.images).toHaveProperty([name!]);
  });
});

describe("assistant folder", () => {
  it("keeps what the user has changed when the setup runs again", async () => {
    const home = NodePath.join(temp, "setup/Assistant");
    write("template/AGENTS.md", "Rules of {{owner}}");
    write("template/Memory/about-me.md", "{{about}}");
    const template = NodePath.join(temp, "template");
    const settings = { ...DEFAULT_SERVER_SETTINGS.ghost, ownerName: "Mia" };
    await writeAssistantFolder(home, settings, "Paints walls.", template);
    const read = (name: string) => NodeFS.readFileSync(NodePath.join(home, name), "utf8");
    expect(read("AGENTS.md")).toBe("Rules of Mia");
    expect(read("Memory/about-me.md")).toBe("Paints walls.");
    NodeFS.writeFileSync(NodePath.join(home, "AGENTS.md"), "My own rules");
    await writeAssistantFolder(home, settings, "Has a dog.", template);
    expect(read("AGENTS.md")).toBe("My own rules");
    expect(read("Memory/about-me.md")).toMatch(/^Paints walls\.\n[-\d]+: Has a dog\.\n$/);
  });

  it("finds a passage by meaning, and by keyword inside a compound word", async () => {
    write("notes/AGENTS.md", "The key rules of the house.");
    write(
      "notes/Home.md",
      "# Flat\nRent is due on the first.\n\n## Spare\nDer Ersatzschlüssel liegt bei Nora.",
    );
    write("notes/Trip.md", "We fly to Porto in May.");
    const root = NodePath.join(temp, "notes");
    const vault = makeVaultIndex({ root, forbidden: [] });
    const vectors = NodePath.join(temp, "search/vectors.json");
    const embed = async (text: string) =>
      Float32Array.from(/holiday|Porto/.test(text) ? [1, 0] : [0, 1]);
    const search = makeNotesSearch(root, vault, vectors, embed);
    expect((await search("holiday", 5))[0]).toMatchObject({
      path: NodePath.join(root, "Trip.md"),
      line: 1,
    });
    const offline = makeNotesSearch(root, vault, NodePath.join(temp, "none.json"), async () => {
      throw new Error("no model");
    });
    expect(await offline("Schlüssel", 5)).toMatchObject([
      { path: NodePath.join(root, "Home.md"), heading: "Spare", line: 4 },
    ]);
    const seen: string[] = [];
    await makeNotesSearch(root, vault, vectors, async (text) => {
      seen.push(text);
      return embed(text);
    })("holiday", 5);
    expect(seen).toEqual(["query: holiday"]);
  });

  it("makes names Finder can hold", () => {
    expect(bundleName("  ../My/App: x. ")).toBe("My App x");
    expect(bundleName("..")).toBeNull();
  });
});
