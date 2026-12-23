import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
import {
  type AtomCommandResult,
  atomCommandFailureMessage,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  GHOST_ORCHESTRATOR_PROJECT,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { truncate } from "@t3tools/shared/String";
import { getMessages } from "gt-react";

import { newMessageId, newProjectId, newThreadId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentProjects, projectEnvironment } from "../state/projects";
import { environmentServerConfigsAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { composerProject } from "./dashboard.logic";

async function valueOf<A, E>(result: AtomCommandResult<A, E>): Promise<A> {
  if (result._tag === "Success") return result.value;
  throw new Error(atomCommandFailureMessage(result, await getMessages()));
}

/** Chats without a project of their own run in the assistant folder. Both calls throw on failure. */
export function useAssistantChat(environmentId: EnvironmentId | null) {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });

  const settingsOf = (environment: EnvironmentId, projectId: ProjectId) => {
    const server =
      appAtomRegistry.get(environmentServerConfigsAtom).get(environment)?.settings ??
      DEFAULT_SERVER_SETTINGS;
    const project = appAtomRegistry
      .get(environmentProjects.projectsAtom)
      .find((candidate) => candidate.id === projectId);
    return resolveProjectSettings(server, projectId, project).settings;
  };

  /** The assistant folder as a project, added when it is none yet. */
  const project = async (environment: EnvironmentId): Promise<ProjectId> => {
    const known = composerProject(
      appAtomRegistry
        .get(environmentProjects.projectsAtom)
        .filter((entry) => entry.environmentId === environment && entry.archivedAt == null),
    );
    if (known) return known.id;
    const projectId = newProjectId();
    await valueOf(
      await createProject({
        environmentId: environment,
        input: {
          projectId,
          title: inferProjectTitleFromPath(GHOST_ORCHESTRATOR_PROJECT),
          workspaceRoot: GHOST_ORCHESTRATOR_PROJECT,
          createWorkspaceRootIfMissing: true,
          defaultModelSelection: null,
        },
      }),
    );
    return projectId;
  };

  const start = async (input: {
    readonly text: string;
    readonly modelSelection: ModelSelection;
    readonly title?: string;
    /** The assistant project when the caller has just made it and it is not in the list yet. */
    readonly projectId?: ProjectId;
  }): Promise<{ readonly threadId: ThreadId; readonly title: string }> => {
    if (environmentId === null) throw new Error("No environment");
    const { text, modelSelection } = input;
    const projectId = input.projectId ?? (await project(environmentId));
    const runtimeMode = settingsOf(environmentId, projectId).defaultRuntimeMode;
    const threadId = newThreadId();
    const title = input.title ?? truncate(text);
    const createdAt = new Date().toISOString();
    await valueOf(
      await startTurn({
        environmentId,
        input: {
          threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          modelSelection,
          titleSeed: title,
          runtimeMode,
          interactionMode: "default",
          bootstrap: {
            createThread: {
              projectId,
              title,
              modelSelection,
              runtimeMode,
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      }),
    );
    return { threadId, title };
  };

  return { start, project, settingsOf };
}
