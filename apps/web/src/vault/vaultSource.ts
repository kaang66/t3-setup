// Vault writes and the graph, next to the reads in dashboardSource.
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { call, ghost, QUIET } from "../dashboard/dashboardSource";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";

export const vaultSource = {
  save: (input: { path: string; markdown: string; baseVersion: string }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.vaultSave, { environmentId, input }, QUIET),
    ),
  create: (input: { dir: string; title: string }) =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.vaultCreate, { environmentId, input }, QUIET),
    ),
  graph: () =>
    call((environmentId) =>
      runAtomCommand(appAtomRegistry, ghost.vaultGraph, { environmentId, input: {} }, QUIET),
    ),
};

/** Whether this connection may write notes; the server decides for real. */
export function useCanEditVault(): boolean {
  return useAtomValue(ghost.vaultSave.permissionAtom(useAtomValue(primaryEnvironmentIdAtom)));
}
