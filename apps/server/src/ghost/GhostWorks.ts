import {
  GhostWorksError,
  type AssetResource,
  type GhostWork,
  AssetWorkspaceAssetNotFoundError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeWorks, type WorkRow } from "./works.ts";

type GhostWorkResource = Extract<AssetResource, { readonly _tag: "ghost-work" }>;

/** The files the app's chats produced or showed, read from the chat history on every call. */
export class GhostWorks extends Context.Service<
  GhostWorks,
  {
    readonly list: Effect.Effect<ReadonlyArray<GhostWork>, GhostWorksError>;
    /** Only listed works resolve, so a client can never name a path of its own. */
    readonly resolve: (
      resource: GhostWorkResource,
    ) => Effect.Effect<GhostWork, AssetWorkspaceAssetNotFoundError>;
  }
>()("t3/ghost/GhostWorks") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const works = makeWorks([]);

  // shortcut: reads every answer of every chat (40 ms at 50 MB of history); keep the paths in
  // a table of their own once opening the page feels slow.
  const rows = sql<WorkRow>`
      SELECT
        CASE WHEN item.type = 'file_change' THEN 'changed'
          WHEN json_extract(item.payload_json, '$.toolName') LIKE '%show_file' THEN 'shown'
          ELSE 'text' END AS source,
        COALESCE(root.thread_id, thread.thread_id) AS "threadId",
        COALESCE(root.title, thread.title) AS "threadTitle",
        COALESCE(json_extract(thread.payload_json, '$.worktreePath'), project.workspace_root) AS root,
        COALESCE(
          json_extract(item.payload_json, '$.text'),
          json_extract(item.payload_json, '$.fileName'),
          json_extract(item.payload_json, '$.input.path'),
          json_extract(item.payload_json, '$.input.message')
        ) AS value
      FROM orchestration_v2_projection_threads AS thread
      JOIN projection_projects AS project ON project.project_id = thread.project_id
      LEFT JOIN orchestration_v2_projection_threads AS root
        ON root.thread_id = json_extract(thread.payload_json, '$.lineage.rootThreadId')
        AND root.deleted_at IS NULL
      JOIN orchestration_v2_projection_turn_items AS item ON item.thread_id = thread.thread_id
      WHERE thread.deleted_at IS NULL
        AND (
          item.type IN ('assistant_message', 'file_change')
          OR (
            item.type = 'dynamic_tool'
            AND (
              json_extract(item.payload_json, '$.toolName') LIKE '%show_file'
              OR json_extract(item.payload_json, '$.toolName') LIKE '%send_to_user'
            )
          )
        )
      ORDER BY item.updated_at, item.ordinal`;

  const list = rows.pipe(
    Effect.flatMap((found) => Effect.promise(() => works.list(found))),
    Effect.mapError(
      (cause) => new GhostWorksError({ message: "Could not read the works.", cause }),
    ),
    Effect.withSpan("GhostWorks.list"),
  );

  const resolve = Effect.fn("GhostWorks.resolve")(function* (resource: GhostWorkResource) {
    // The list lives in memory, so after a restart an open page asks before it was read.
    if (!works.has(resource.id)) yield* Effect.ignore(list);
    const work = yield* Effect.promise(() => works.find(resource.id));
    if (work === null) return yield* new AssetWorkspaceAssetNotFoundError({ resource });
    return work;
  });

  return GhostWorks.of({ list, resolve });
});

export const layer = Layer.effect(GhostWorks, make);
