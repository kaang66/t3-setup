import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as GhostDashboard from "../../../ghost/GhostDashboard.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { NotesToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(NotesToolkit, {
  notes_search: McpToolAccess.readsAsCaller(({ query, limit }) =>
    Effect.gen(function* () {
      const ghost = yield* GhostDashboard.GhostDashboard;
      const passages = yield* ghost
        .notesSearch({ query, limit: limit ?? 5 })
        .pipe(
          Effect.mapError(
            ({ message }) => new OrchestratorMcpFailure({ code: "invalid_request", message }),
          ),
        );
      return { passages };
    }),
  ),
});
