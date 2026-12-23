// oxlint-disable effecttsgo/node-builtin-import -- a new folder's group id is minted with randomUUID, as threadGroups.ts does, and the vault is read as sources.ts reads it
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  CommandId,
  ThreadGroup,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2DomainEvent,
  type ThreadId,
} from "@t3tools/contracts";
import { GHOST_FALLBACK_FOLDER, folderPrompt, pickFolder } from "@t3tools/shared/ghostFolders";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { canShareGroup } from "../orchestration-v2/threadGroups.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { ghostHome } from "./home.ts";

/**
 * Files a chat into a project (a thread group) as soon as a turn starts in one without a group. The
 * text generation model picks an existing project or names a new one from the title and first
 * message. After a failure the next turn tries again; a chat that settles without a project goes to
 * the fallback at the latest.
 */
export class GhostFolders extends Context.Service<
  GhostFolders,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly fileThread: (threadId: ThreadId, settled: boolean) => Effect.Effect<void>;
  }
>()("t3/ghost/GhostFolders") {}

/** The user's optional note on what belongs in which project. */
const RULES_NOTE = "Projects.md";
const readRules = () =>
  NodeFSP.readFile(NodePath.join(ghostHome(), RULES_NOTE), "utf8").then(
    // Without the frontmatter.
    (text) => text.replace(/^---\n[\s\S]*?\n---\n/u, ""),
    () => "",
  );

const decodeGroup = Schema.decodeUnknownOption(Schema.fromJsonString(ThreadGroup));

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const sql = yield* SqlClient.SqlClient;
  // One at a time: threads settled together must see the folder the first of them creates.
  const slot = yield* Semaphore.make(1);

  const listFolders = Effect.fnUntraced(function* () {
    const rows = yield* sql<{ readonly group_json: string }>`
      SELECT DISTINCT json_extract(payload_json, '$.group') AS group_json
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND archived_at IS NULL
        AND json_extract(payload_json, '$.group.id') IS NOT NULL`;
    const byId = new Map<string, ThreadGroup>();
    for (const group of rows.flatMap((row) => Option.toArray(decodeGroup(row.group_json)))) {
      // Members can disagree on the picture after an older client wrote one of them.
      if (!byId.get(group.id)?.icon) byId.set(group.id, group);
    }
    return [...byId.values()];
  });

  const firstMessage = Effect.fnUntraced(function* (thread: OrchestrationV2ThreadShell) {
    const rows = yield* sql<{ readonly text: string | null }>`
      SELECT json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${thread.id} AND role = 'user'
      ORDER BY created_at, message_id LIMIT 1`;
    return rows[0]?.text ?? "";
  });

  const askModel = Effect.fnUntraced(function* (
    thread: OrchestrationV2ThreadShell,
    folders: ReadonlyArray<ThreadGroup>,
  ) {
    const project = yield* projects.get(thread.projectId);
    if (Option.isNone(project)) return GHOST_FALLBACK_FOLDER;
    const settings = resolveProjectSettings(
      yield* serverSettings.getSettings,
      thread.projectId,
    ).settings;
    const result = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd: project.value.workspaceRoot,
      prompt: folderPrompt({
        title: thread.title,
        firstMessage: yield* firstMessage(thread),
        folders: folders.map((folder) => folder.name),
        // iCloud may first have to download the note.
        rules: yield* Effect.promise(readRules).pipe(
          Effect.timeout("10 seconds"),
          Effect.orElseSucceed(() => ""),
        ),
      }),
      modelSelection: settings.textGenerationModelSelection,
    });
    return result.transcription;
  });

  const fileThread: GhostFolders["Service"]["fileThread"] = Effect.fn("GhostFolders.fileThread")(
    function* (threadId, settled) {
      // Read inside the slot: the thread may have been filed while this waited.
      const thread = yield* engine.getThreadShell(threadId);
      if (
        thread === null ||
        thread.group != null ||
        thread.archivedAt !== null ||
        !canShareGroup(thread)
      )
        return;
      // The sidebar does not list routine chats.
      if (thread.scheduledTaskId !== undefined) return;
      if (!(yield* serverSettings.getSettings).threadGroupsEnabled) return;
      const folders = yield* listFolders();
      const answer = yield* askModel(thread, folders).pipe(
        Effect.timeout("60 seconds"),
        Effect.catchCause((cause) =>
          Effect.logWarning("ghost folder pick failed", { cause }).pipe(Effect.as("")),
        ),
      );
      const picked =
        pickFolder(answer, folders) ??
        (settled ? pickFolder(GHOST_FALLBACK_FOLDER, folders) : null);
      if (picked === null) return;
      const group: ThreadGroup =
        "existing" in picked ? picked.existing : { id: NodeCrypto.randomUUID(), ...picked };
      // expectedGroup null: a folder the user chose by hand while the model answered wins.
      yield* engine.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make(`server:ghost-folder:${thread.id}:${NodeCrypto.randomUUID()}`),
        threadId: thread.id,
        group,
        expectedGroup: null,
      });
    },
    slot.withPermits(1),
    Effect.catchCause((cause) => Effect.logWarning("filing a thread failed", { cause })),
  );

  const handle = (event: OrchestrationV2DomainEvent) =>
    event.type === "run.created"
      ? fileThread(event.payload.threadId, false)
      : event.type === "thread.settled"
        ? fileThread(event.payload.id, true)
        : Effect.void;

  const start: GhostFolders["Service"]["start"] = Effect.fn("GhostFolders.start")(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        // Forked so a slow model answer never holds up the next event.
        event.type === "run.created" || event.type === "thread.settled"
          ? Effect.forkDetach(handle(event))
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("ghost folder event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start, fileThread } satisfies GhostFolders["Service"];
});

export const layer = Layer.effect(GhostFolders, make);
