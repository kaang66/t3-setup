import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { toastManager } from "../components/ui/toast";
import { stackedThreadToast } from "../components/ui/toastHelpers";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useThreadShell } from "../state/entities";

/**
 * A setup that is not finished yet. It outlives a reload and a restart of the app, because the chat
 * that builds the look goes on by itself.
 */
const SetupRun = Schema.NullOr(
  Schema.Struct({
    environmentId: EnvironmentId,
    /** The chat that builds the look; null when none was asked for. */
    lookThreadId: Schema.NullOr(ThreadId),
    healthThreadId: Schema.NullOr(ThreadId),
  }),
);
export type SetupRun = NonNullable<typeof SetupRun.Type>;

export type LookProgress = "none" | "working" | "waiting" | "done" | "stopped";

export function useSetupRun() {
  return useLocalStorage("t3code:setup-run:v1", null, SetupRun);
}

export function useLookProgress(run: SetupRun | null): LookProgress {
  const shell = useThreadShell(
    run?.lookThreadId ? scopeThreadRef(run.environmentId, run.lookThreadId) : null,
  );
  if (!run?.lookThreadId) return "none";
  if (shell === null) return "working";
  if (shell.hasPendingApprovals || shell.hasPendingUserInput) return "waiting";
  if (shell.latestRun === null || isThreadWorking(shell)) return "working";
  return shell.latestRun.status === "completed" ? "done" : "stopped";
}

/** Someone who left the setup early hears about the finished look, which still needs a restart. */
export function useSetupFinishedNotice(): void {
  const gt = useGT();
  const navigate = useNavigate();
  const [run] = useSetupRun();
  const progress = useLookProgress(run);
  const inSetup = useRouterState({
    select: (router) => router.location.pathname.startsWith("/welcome"),
  });
  const finished = !inSetup && progress === "done";
  const title = gt`Your look is ready`;
  const description = gt`One restart gives the app its name and icon.`;
  const action = gt`Finish`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a toast lives outside React and follows a chat that ends by itself
  useEffect(() => {
    if (!finished) return;
    const id = toastManager.add(
      stackedThreadToast({
        type: "success",
        title,
        description,
        timeout: 0,
        actionProps: { children: action, onClick: () => void navigate({ to: "/welcome" }) },
      }),
    );
    return () => toastManager.close(id);
  }, [action, description, finished, navigate, title]);
}
