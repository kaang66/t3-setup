// oxlint-disable-next-line effecttsgo/node-builtin-import -- one path join, as in home.ts
import * as NodePath from "node:path";

import {
  GhostDashboardError,
  GhostVaultError,
  type GhostDashboardSnapshot,
  type GhostNotesHit,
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
import { ghostHome } from "./home.ts";
import { makeNotesSearch } from "./notesSearch.ts";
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
    readonly notesSearch: (input: {
      readonly query: string;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<GhostNotesHit>, GhostVaultError>;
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
  let current: {
    key: string;
    paths: GhostPaths;
    dashboard: Dashboard;
    memory: boolean;
    notesSearch: ReturnType<typeof makeNotesSearch>;
  } | null = null;

  // Rebuilt only when the notes folder or a switch changes: the dashboard keeps its last snapshot.
  const open = serverSettings.getSettings.pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((settings) => {
      const vaultPath = settings?.ghost.vaultPath ?? "";
      const {
        report = true,
        calendar = true,
        health = false,
        memory = true,
      } = settings?.ghost.features ?? {};
      const key = [vaultPath, report, calendar, health, memory].join("\n");
      if (current?.key !== key) {
        const paths = ghostPaths(vaultPath);
        const dashboard = makeDashboard(paths, { report, calendar, health });
        const vectorFile = NodePath.join(ghostHome(), ".search/vectors.json");
        const notesSearch = makeNotesSearch(paths.vault.root, dashboard.vault, vectorFile);
        current = { key, paths, dashboard, memory, notesSearch };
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
    notesSearch: Effect.fn("GhostDashboard.notesSearch")(function* ({ query, limit }) {
      return yield* vault(async ({ memory, notesSearch }) => {
        if (!memory)
          throw new GhostVaultError({
            reason: "switched_off",
            message: "The user switched the memory off in Settings.",
          });
        return notesSearch(query, limit);
      });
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
