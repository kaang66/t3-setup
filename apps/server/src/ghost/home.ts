// oxlint-disable effecttsgo/node-builtin-import -- plain path helpers shared by the assistant's file sources
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { GHOST_ORCHESTRATOR_PROJECT } from "@t3tools/contracts";

export const ghostHome = (home = NodeOS.homedir()) =>
  NodePath.normalize(GHOST_ORCHESTRATOR_PROJECT.replace(/^~/, () => home));

/** The Mac app this server runs in, or null for a server started any other way. */
export const appBundle = /^(.+?\.app)\//.exec(process.execPath)?.[1] ?? null;

// oxlint-disable-next-line t3code/no-global-process-runtime -- decides which app layout and tools this machine has, once
export const onWindows = process.platform === "win32";

/** The folder of the Windows app this server runs in, or null for a server started any other way. */
export const windowsFolder =
  onWindows &&
  NodeFS.existsSync(NodePath.join(NodePath.dirname(process.execPath), "resources", "ghost"))
    ? NodePath.dirname(process.execPath)
    : null;

/** Folders that may hold what the app ships beside its code: the packaged app, or this checkout. */
const roots = [
  ...(process.env.GHOST_RESOURCES ? [process.env.GHOST_RESOURCES] : []),
  ...(appBundle === null ? [] : [NodePath.join(appBundle, "Contents/Resources/ghost")]),
  ...(windowsFolder === null ? [] : [NodePath.join(windowsFolder, "resources", "ghost")]),
  NodePath.resolve(import.meta.dirname, "../../../../release/ghost-resources"),
  NodePath.resolve(import.meta.dirname, "../../../release/ghost-resources"),
  NodePath.resolve(import.meta.dirname, "../../../../assets/ghost"),
];

/** Path of a shipped helper or template. A missing one keeps its first path, so its reader says so. */
export function ghostHelper(name: string): string {
  const paths = roots.map((root) => NodePath.join(root, name));
  return paths.find((path) => NodeFS.existsSync(path)) ?? paths[0]!;
}
