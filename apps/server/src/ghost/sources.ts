// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- each source is one async read or helper run in local time; GhostDashboard wraps them once
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  GhostCalendarEvent,
  GhostDashboardSnapshot,
  GhostDashboardSourceId,
  GhostDashboardSourceState,
  GhostSettings,
  GhostTodo,
} from "@t3tools/contracts";
import { GHOST_CALENDAR_DAYS_AHEAD, GHOST_CALENDAR_DAYS_BACK } from "@t3tools/contracts";

import {
  addTodo,
  eventKitToEvent,
  mergeCalendar,
  morningTimes,
  parseHealth,
  parseTodos,
  setTodoDone,
  toLocalIso,
  type EventKitEvent,
} from "./dashboardParsers.ts";
import { normalizeHealth } from "./health.ts";
import { ghostHelper, ghostHome } from "./home.ts";
import { makeVaultIndex, type VaultOptions } from "./vault.ts";

export type GhostPaths = {
  readonly vault: VaultOptions;
  readonly reports: string;
  readonly todos: string;
  readonly kalenderApp: string;
  /** Newest first wins: Shortcuts can only write into its own iCloud folder on some iPhones. */
  readonly health: ReadonlyArray<string>;
};

/** Which optional sources the user switched on during setup. */
export type GhostSwitches = Pick<GhostSettings["features"], "report" | "calendar" | "health">;

export function ghostPaths(vaultPath = "", home = NodeOS.homedir()): GhostPaths {
  const root = ghostHome(home);
  const icloud = NodePath.join(home, "Library/Mobile Documents");
  const chosen = vaultPath.replace(/^~(?=\/|$)/, home);
  return {
    vault: { root: NodePath.isAbsolute(chosen) ? chosen : root, forbidden: [] },
    reports: NodePath.join(root, "Reports"),
    todos: NodePath.join(root, "To-dos.md"),
    kalenderApp: ghostHelper("AssistantCalendar.app"),
    health: [
      // iCloud for Windows.
      NodePath.join(home, "iCloudDrive/Assistant/health.json"),
      NodePath.join(home, "iCloudDrive/iCloud~is~workflow~my~workflows/health.json"),
      NodePath.join(icloud, "com~apple~CloudDocs/Assistant/health.json"),
      NodePath.join(icloud, "iCloud~is~workflow~my~workflows/Documents/health.json"),
    ],
  };
}

const HOUR = 60 * 60 * 1000;
// The report comes once a night; only a missed night is a problem.
const NIGHTLY = 30 * HOUR;
const OLD_SNAPSHOT_MS = HOUR / 6;
// A full disk makes macOS offload vault notes to iCloud, and reading one back can take minutes.
const SOURCE_WAIT_MS = 10_000;

function run(
  command: string,
  args: ReadonlyArray<string>,
  options: { timeoutMs: number; cwd?: string; env?: NodeJS.ProcessEnv; stdin?: string },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      command,
      [...args],
      {
        timeout: options.timeoutMs,
        cwd: options.cwd,
        env: options.env,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout, stderr) =>
        error
          ? reject(new Error(`${NodePath.basename(command)}: ${stderr.trim() || error.message}`))
          : resolve(stdout),
    );
    // A child that exits before reading raises EPIPE here, uncaught it would end the server.
    child.stdin?.on("error", () => {});
    if (options.stdin !== undefined) child.stdin?.end(options.stdin);
  });
}

type SourceResult<T> = {
  value: T;
  state: GhostDashboardSourceState["state"];
  detail: string | null;
};
const ok = <T>(value: T, detail: string | null = null): SourceResult<T> => ({
  value,
  state: "ok",
  detail,
});
const stale = <T>(value: T, detail: string): SourceResult<T> => ({ value, state: "stale", detail });
const missing = <T>(value: T, detail: string): SourceResult<T> => ({
  value,
  state: "missing",
  detail,
});

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const stat = (path: string) => NodeFSP.stat(path).catch(() => null);

const REPORT_NAME = /^(\d{4}-\d{2}-\d{2})\.md$/;

async function readMorning(paths: GhostPaths, now: Date) {
  const names = await NodeFSP.readdir(paths.reports).catch(() => [] as string[]);
  const latest = names
    .filter((name) => REPORT_NAME.test(name))
    .toSorted()
    .at(-1);
  // Nothing is wrong before the first night, and the page says "No report yet" itself.
  if (!latest) return ok(null);
  const path = NodePath.join(paths.reports, latest);
  const date = latest.slice(0, 10);
  const markdown = await NodeFSP.readFile(path, "utf8");
  const report = { date, ...morningTimes(markdown, date), markdown, path };
  return now.getTime() - (await NodeFSP.stat(path)).mtimeMs > NIGHTLY
    ? stale(report, "No new report since the last night shift.")
    : ok(report);
}

type KalenderOutput = { status: string; events: EventKitEvent[] };

async function readEventKit(paths: GhostPaths, request: boolean): Promise<KalenderOutput | null> {
  if (!(await stat(paths.kalenderApp))) return null;
  const out = NodePath.join(NodeOS.tmpdir(), `ghost-kalender-${NodeCrypto.randomUUID()}.json`);
  // Waiting fails when the helper is done before the wait begins; its file is complete then.
  let failure: unknown;
  try {
    // `open -g` keeps it in the background and makes the helper its own app for macOS privacy.
    await run(
      "/usr/bin/open",
      [
        "-g",
        "-W",
        "-n",
        "-a",
        paths.kalenderApp,
        "--args",
        "--out",
        out,
        "--days",
        String(GHOST_CALENDAR_DAYS_AHEAD),
        // Ignored by a helper built before it knew the option; then only today onwards comes.
        "--back",
        String(GHOST_CALENDAR_DAYS_BACK),
        ...(request ? ["--request"] : []),
      ],
      { timeoutMs: request ? 120_000 : 20_000 },
    ).catch((cause: unknown) => {
      failure = cause;
    });
    const json = await NodeFSP.readFile(out, "utf8").catch((cause: unknown) => {
      throw failure ?? cause;
    });
    return JSON.parse(json) as KalenderOutput;
  } finally {
    await NodeFSP.rm(out, { force: true });
  }
}

async function readCalendar(paths: GhostPaths, now: Date, request: boolean) {
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - GHOST_CALENDAR_DAYS_BACK,
  );
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + GHOST_CALENDAR_DAYS_AHEAD);
  const none: GhostCalendarEvent[] = [];
  const kit = await readEventKit(paths, request);
  if (kit === null) return missing(none, "This build has no calendar helper.");
  if (kit.status !== "fullAccess") {
    return missing(
      none,
      kit.status === "notDetermined"
        ? "Press refresh on the home page and allow AssistantCalendar."
        : "Allow AssistantCalendar in System Settings > Privacy & Security > Calendars.",
    );
  }
  return ok(mergeCalendar(kit.events.map(eventKitToEvent), from, to));
}

const sortTodos = (todos: ReadonlyArray<GhostTodo>) =>
  todos.toSorted(
    (a, b) => Number(a.done) - Number(b.done) || (a.due ?? "9").localeCompare(b.due ?? "9"),
  );

const readTodoFile = (paths: GhostPaths) =>
  NodeFSP.readFile(paths.todos, "utf8").catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return "# To-dos\n\n";
    throw cause;
  });

const listTodos = (markdown: string): GhostTodo[] =>
  sortTodos(parseTodos(markdown).map(({ line: _line, ...todo }) => todo));

/** Written beside the file and renamed, so an editor or agent never reads half a list. */
async function writeTodoFile(paths: GhostPaths, markdown: string): Promise<GhostTodo[]> {
  await NodeFSP.mkdir(NodePath.dirname(paths.todos), { recursive: true });
  const temp = `${paths.todos}.${NodeCrypto.randomUUID()}.tmp`;
  await NodeFSP.writeFile(temp, markdown);
  await NodeFSP.rename(temp, paths.todos);
  return listTodos(markdown);
}

async function readHealth(paths: GhostPaths, now: Date) {
  const files = await Promise.all(
    paths.health.map(async (path) => ({ path, at: (await stat(path))?.mtimeMs ?? 0 })),
  );
  const newest = files.toSorted((a, b) => b.at - a.at)[0];
  if (!newest || newest.at === 0) return missing(null, "No export from the iPhone yet.");
  const health = parseHealth(normalizeHealth(await NodeFSP.readFile(newest.path, "utf8"), now));
  if (!health) return missing(null, "health.json has no days.");
  return now.getTime() - Date.parse(health.updatedAt) > 36 * HOUR
    ? stale(health, "The last iPhone export is older than a day.")
    : ok(health);
}

export function makeDashboard(
  paths: GhostPaths,
  switches: GhostSwitches,
  sourceWaitMs = SOURCE_WAIT_MS,
) {
  const vault = makeVaultIndex(paths.vault);
  // A read that outlasts the wait goes on and is joined by the next build, never started twice:
  // each stuck file read holds one of Node's few file threads.
  const reading = new Map<GhostDashboardSourceId, Promise<SourceResult<unknown>>>();
  const lastValue = new Map<GhostDashboardSourceId, unknown>();

  async function source<T>(
    id: GhostDashboardSourceId,
    fallback: T,
    read: () => Promise<SourceResult<T>>,
    waitMs = sourceWaitMs,
  ): Promise<{ value: T; state: GhostDashboardSourceState }> {
    // One id always reads the same type.
    let pending = reading.get(id) as Promise<SourceResult<T>> | undefined;
    if (!pending) {
      pending = read()
        .then((done) => {
          lastValue.set(id, done.value);
          return done;
        })
        .catch((cause: unknown) => missing(fallback, message(cause)))
        .finally(() => reading.delete(id));
      reading.set(id, pending);
    }
    let timer: NodeJS.Timeout | undefined;
    const patience = new Promise<SourceResult<T>>((resolve) => {
      timer = setTimeout(() => {
        const detail = "Still reading; the files may be on their way from iCloud.";
        resolve(
          lastValue.has(id) ? stale(lastValue.get(id) as T, detail) : missing(fallback, detail),
        );
      }, waitMs);
    });
    const result = await Promise.race([pending, patience]).finally(() => clearTimeout(timer));
    return {
      value: result.value,
      state: { id, state: result.state, detail: result.detail, checkedAt: toLocalIso(new Date()) },
    };
  }

  async function build(options: {
    requestCalendarAccess: boolean;
  }): Promise<GhostDashboardSnapshot> {
    const now = new Date();
    const [morning, calendar, todos, health, recent] = await Promise.all([
      switches.report ? source("morning", null, () => readMorning(paths, now)) : null,
      switches.calendar
        ? source(
            "calendar",
            [] as GhostCalendarEvent[],
            () => readCalendar(paths, now, options.requestCalendarAccess),
            // The helper has its own limit: the user may be answering the macOS prompt.
            options.requestCalendarAccess ? 130_000 : 25_000,
          )
        : null,
      source("todos", [] as GhostTodo[], async () => ok(listTodos(await readTodoFile(paths)))),
      switches.health ? source("health", null, () => readHealth(paths, now)) : null,
      source("vault", [], async () => ok(await vault.recent(12))),
    ]);
    return {
      generatedAt: toLocalIso(now),
      morning: morning?.value ?? null,
      calendar: calendar?.value ?? [],
      todos: todos.value,
      health: health?.value ?? null,
      vaultRecent: recent.value,
      // A source that is switched off is not listed, so its row stays away too.
      sources: [morning, calendar, todos, health, recent].flatMap((read) =>
        read ? [read.state] : [],
      ),
    };
  }

  let cached: GhostDashboardSnapshot | null = null;
  let inflight: Promise<GhostDashboardSnapshot> | null = null;
  const rebuild = (options: { requestCalendarAccess: boolean }) => {
    inflight ??= build(options)
      .then((snapshot) => (cached = snapshot))
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  return {
    vault,
    /**
     * The cached snapshot right away; a copy older than a minute is rebuilt in the background.
     * The dashboard asks only when it opens, so a copy from hours ago waits for the rebuild,
     * though not for long: a source may hang while the Mac is offline.
     */
    async snapshot(): Promise<GhostDashboardSnapshot> {
      if (!cached) return rebuild({ requestCalendarAccess: false });
      const old = cached;
      const age = Date.now() - Date.parse(old.generatedAt);
      if (age <= 60_000) return old;
      const fresh = rebuild({ requestCalendarAccess: false });
      if (age <= OLD_SNAPSHOT_MS) return old;
      let timer: NodeJS.Timeout | undefined;
      const patience = new Promise<GhostDashboardSnapshot>((resolve) => {
        timer = setTimeout(() => resolve(old), 5_000);
      });
      return Promise.race([fresh, patience]).finally(() => clearTimeout(timer));
    },
    /** Reads every source again; the one place that may show the macOS calendar prompt. */
    refresh: () =>
      (inflight ?? Promise.resolve()).then(() => rebuild({ requestCalendarAccess: true })),
    async todoToggle(id: string, done: boolean) {
      const next = setTodoDone(await readTodoFile(paths), id, done);
      if (next === null) throw new Error("That to-do has changed. Refresh and try again.");
      const todos = await writeTodoFile(paths, next);
      if (cached) cached = { ...cached, todos };
      return todos.find((todo) => todo.id === id)!;
    },
    async todoAdd(title: string, due: string | null) {
      const before = await readTodoFile(paths);
      const todos = await writeTodoFile(paths, addTodo(before, title, due));
      if (cached) cached = { ...cached, todos };
      return parseTodos(addTodo(before, title, due))[0]!;
    },
  };
}
