// The one place the app's dashboard and vault pages talk to the server. Both read from this
// computer's own server, since that is where the vault, the calendar and the to-do list live.
import { useAtomValue } from "@effect/atom-react";
import { createGhostDashboardEnvironmentAtoms } from "@t3tools/client-runtime/state/ghost-dashboard";
import {
  type AtomCommandResult,
  atomCommandFailureMessage,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, GhostSetupInput } from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";
import { useEffect } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "../state/presentation";
import {
  createConnectedEnvironmentIdAtom,
  primaryEnvironmentIdAtom,
} from "../state/primaryEnvironment";

export const ghost = createGhostDashboardEnvironmentAtoms(connectionAtomRuntime);

export const QUIET = { reportFailure: false };
const CONNECT_WAIT_MS = 10_000;

const connectedPrimaryAtom = createConnectedEnvironmentIdAtom({
  environmentIdAtom: primaryEnvironmentIdAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
});

// The app opens on a page that asks before the connection to the server stands.
function primaryEnvironment(): Promise<EnvironmentId> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      void getMessages().then((m) =>
        reject(new Error(m(msg("This computer's server is not connected.")))),
      );
    }, CONNECT_WAIT_MS);
    const stop = appAtomRegistry.subscribe(
      connectedPrimaryAtom,
      (environmentId) => {
        if (environmentId === null) return;
        clearTimeout(timer);
        // The first call is synchronous, before `stop` exists.
        queueMicrotask(() => stop());
        resolve(environmentId);
      },
      { immediate: true },
    );
  });
}

export async function call<A, E>(
  run: (environmentId: EnvironmentId) => Promise<AtomCommandResult<A, E>>,
): Promise<A> {
  const result = await run(await primaryEnvironment());
  if (result._tag === "Success") return result.value;
  throw new Error(atomCommandFailureMessage(result, await getMessages()));
}

export const dashboardSource = {
  snapshot: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.snapshot, { environmentId, input: {} }, QUIET),
    ),
  /** The only call that may make macOS ask for calendar access. */
  refresh: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.refresh, { environmentId, input: {} }, QUIET),
    ),
  todoToggle: (input: { id: string; done: boolean }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.todoToggle, { environmentId, input }, QUIET),
    ),
  todoAdd: (input: { title: string; due: string | null }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.todoAdd, { environmentId, input }, QUIET),
    ),
  vaultList: (input: { dir: string }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.vaultList, { environmentId, input }, QUIET),
    ),
  vaultRead: (input: { path: string }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.vaultRead, { environmentId, input }, QUIET),
    ),
  vaultSearch: (input: { query: string; limit: number }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.vaultSearch, { environmentId, input }, QUIET),
    ),
  prepare: (input: GhostSetupInput) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.prepare, { environmentId, input }, QUIET),
    ),
  look: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.look, { environmentId, input: {} }, QUIET),
    ),
  rebrand: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.rebrand, { environmentId, input: {} }, QUIET),
    ),
  works: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.works, { environmentId, input: {} }, QUIET),
    ),
  dictations: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.dictations, { environmentId, input: {} }, QUIET),
    ),
};

/** Runs `retry` when the server comes back, for a page that shows a failed read. */
export function useOnReconnect(retry: () => void): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds a connection listener while the failed page is mounted
  useEffect(
    () =>
      appAtomRegistry.subscribe(connectedPrimaryAtom, (environmentId) => {
        if (environmentId !== null) retry();
      }),
    [retry],
  );
}

/** Whether this connection may change the private to-do list; the server decides for real. */
export function useCanEditTodos(): boolean {
  return useAtomValue(ghost.todoToggle.permissionAtom(useAtomValue(primaryEnvironmentIdAtom)));
}
