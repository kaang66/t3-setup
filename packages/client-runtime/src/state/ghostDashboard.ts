import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export function createGhostDashboardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    snapshot: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-dashboard:snapshot",
      tag: WS_METHODS.ghostDashboardSnapshot,
    }),
    refresh: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-dashboard:refresh",
      tag: WS_METHODS.ghostDashboardRefresh,
    }),
    todoToggle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-dashboard:todo-toggle",
      tag: WS_METHODS.ghostDashboardTodoToggle,
    }),
    todoAdd: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-dashboard:todo-add",
      tag: WS_METHODS.ghostDashboardTodoAdd,
    }),
    vaultList: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-vault:list",
      tag: WS_METHODS.ghostVaultList,
    }),
    vaultRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-vault:read",
      tag: WS_METHODS.ghostVaultRead,
    }),
    vaultSearch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-vault:search",
      tag: WS_METHODS.ghostVaultSearch,
    }),
    vaultSave: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-vault:save",
      tag: WS_METHODS.ghostVaultSave,
    }),
    vaultCreate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-vault:create",
      tag: WS_METHODS.ghostVaultCreate,
    }),
    vaultGraph: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-vault:graph",
      tag: WS_METHODS.ghostVaultGraph,
    }),
    works: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-works:list",
      tag: WS_METHODS.ghostWorksList,
    }),
    prepare: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-setup:prepare",
      tag: WS_METHODS.ghostSetupPrepare,
    }),
    look: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-setup:look",
      tag: WS_METHODS.ghostSetupLook,
    }),
    rebrand: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-setup:rebrand",
      tag: WS_METHODS.ghostSetupRebrand,
    }),
    dictations: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ghost-dictations:list",
      tag: WS_METHODS.ghostDictationsList,
    }),
  };
}
