import {
  GhostDashboardError,
  GhostVaultError,
  type GhostDashboardSnapshot,
  type GhostTodo,
  type GhostVaultCreateResult,
  type GhostVaultGraph,
  type GhostVaultListResult,
  type GhostVaultNoteRef,
  type GhostVaultReadResult,
  type GhostVaultSaveResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerSettings from "../serverSettings.ts";
import { ghostPaths, makeDashboard, type GhostPaths } from "./sources.ts";
import { createVaultNote, listVaultDir, saveVaultNote } from "./vault.ts";

export class GhostDashboard extends Context.Service<
  GhostDashboard,
  {
    readonly snapshot: Effect.Effect<GhostDashboardSnapshot>;
    readonly refresh: Effect.Effect<GhostDashboardSnapshot>;
    readonly todoToggle: (
      id: string,
      done: boolean,
    ) => Effect.Effect<GhostTodo, GhostDashboardError>;
    readonly todoAdd: (input: {
      readonly title: string;
      readonly due: string | null;
    }) => Effect.Effect<GhostTodo, GhostDashboardError>;
    readonly vaultList: (dir: string) => Effect.Effect<GhostVaultListResult, GhostVaultError>;
    readonly vaultRead: (path: string) => Effect.Effect<GhostVaultReadResult, GhostVaultError>;
    readonly vaultSearch: (input: {
      readonly query: string;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<GhostVaultNoteRef>, GhostVaultError>;
    readonly vaultSave: (input: {
      readonly path: string;
      readonly markdown: string;
      readonly baseVersion: string;
    }) => Effect.Effect<GhostVaultSaveResult, GhostVaultError>;
    readonly vaultCreate: (input: {
      readonly dir: string;
      readonly title: string;
    }) => Effect.Effect<GhostVaultCreateResult, GhostVaultError>;
    readonly vaultGraph: Effect.Effect<GhostVaultGraph, GhostVaultError>;
  }
>()("t3/ghost/GhostDashboard") {}

type Dashboard = ReturnType<typeof makeDashboard>;

const isGhostVaultError = Schema.is(GhostVaultError);

const toVaultError = (cause: unknown) =>
  isGhostVaultError(cause)
    ? cause
    : new GhostVaultError({ reason: "read_failed", message: "Could not read the vault.", cause });

const toDashboardError = (cause: unknown) =>
  new GhostDashboardError({
    message:
      cause instanceof Error && cause.message.trim() ? cause.message : "To-do change failed.",
    cause,
  });

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  let current: { key: string; paths: GhostPaths; dashboard: Dashboard } | null = null;

  // Rebuilt only when the notes folder or a switch changes: the dashboard keeps its last snapshot.
  const open = serverSettings.getSettings.pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((settings) => {
      const vaultPath = settings?.ghost.vaultPath ?? "";
      const { report = true, calendar = true, health = false } = settings?.ghost.features ?? {};
      const key = [vaultPath, report, calendar, health].join("\n");
      if (current?.key !== key) {
        const paths = ghostPaths(vaultPath);
        current = { key, paths, dashboard: makeDashboard(paths, { report, calendar, health }) };
      }
      return current;
    }),
  );
  const vault = <A>(run: (now: NonNullable<typeof current>) => Promise<A>) =>
    Effect.flatMap(open, (now) => Effect.tryPromise({ try: () => run(now), catch: toVaultError }));
  const todo = <A>(run: (dashboard: Dashboard) => Promise<A>) =>
    Effect.flatMap(open, (now) =>
      Effect.tryPromise({ try: () => run(now.dashboard), catch: toDashboardError }),
    );

  return GhostDashboard.of({
    // Every source catches its own failure, so building a snapshot never rejects.
    snapshot: open.pipe(
      Effect.flatMap(({ dashboard }) => Effect.promise(() => dashboard.snapshot())),
      Effect.withSpan("GhostDashboard.snapshot"),
    ),
    refresh: open.pipe(
      Effect.flatMap(({ dashboard }) => Effect.promise(() => dashboard.refresh())),
      Effect.withSpan("GhostDashboard.refresh"),
    ),
    todoToggle: Effect.fn("GhostDashboard.todoToggle")(function* (id, done) {
      return yield* todo((dashboard) => dashboard.todoToggle(id, done));
    }),
    todoAdd: Effect.fn("GhostDashboard.todoAdd")(function* (input) {
      return yield* todo((dashboard) => dashboard.todoAdd(input.title, input.due));
    }),
    vaultList: Effect.fn("GhostDashboard.vaultList")(function* (dir) {
      return yield* vault(({ paths }) => listVaultDir(paths.vault, dir));
    }),
    vaultRead: Effect.fn("GhostDashboard.vaultRead")(function* (path) {
      return yield* vault(({ dashboard }) => dashboard.vault.read(path));
    }),
    vaultSearch: Effect.fn("GhostDashboard.vaultSearch")(function* (input) {
      return yield* vault(({ dashboard }) => dashboard.vault.search(input.query, input.limit));
    }),
    vaultSave: Effect.fn("GhostDashboard.vaultSave")(function* (input) {
      return yield* vault(({ paths }) => saveVaultNote(paths.vault, input));
    }),
    vaultCreate: Effect.fn("GhostDashboard.vaultCreate")(function* (input) {
      return yield* vault(({ paths }) => createVaultNote(paths.vault, input));
    }),
    vaultGraph: vault(({ dashboard }) => dashboard.vault.graph()).pipe(
      Effect.withSpan("GhostDashboard.vaultGraph"),
    ),
  });
});

export const layer = Layer.effect(GhostDashboard, make);
