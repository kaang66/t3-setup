import { useAtomValue } from "@effect/atom-react";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { syncAppName } from "../branding";
import { dashboardSource, useOnReconnect } from "../dashboard/dashboardSource";
import { applyOwnLook } from "../ghostDesign";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";
import { primaryServerConfigAtom } from "../state/server";

const LIVE_MS = 3_000;

/** What the last read said, for the setup window and the look settings. */
type LookState = { readonly name: string; readonly problems: ReadonlyArray<string> } | null;
let state: LookState = null;
const listeners = new Set<() => void>();
let reading: Promise<void> | null = null;

/** Reads the look and shows it. Calls that overlap share one read. */
export function refreshOwnLook(): Promise<void> {
  reading ??= (async () => {
    const look = await dashboardSource.look();
    if (look === null) return;
    await applyOwnLook(look, resolvePrimaryEnvironmentHttpUrl("/"));
    if (state?.name === look.name && state.problems.join() === look.problems.join()) return;
    state = { name: look.name, problems: look.problems };
    for (const listener of listeners) listener();
  })().finally(() => {
    reading = null;
  });
  return reading;
}

const refreshQuietly = () => void refreshOwnLook().catch(() => undefined);

export function useOwnLookState(): LookState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );
}

/**
 * Keeps the user's look and app name as they are on disk. The setup window follows a look while it
 * is being built; elsewhere a read on every page change and window focus is enough.
 */
export function useOwnAppearance(): void {
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  const settingUp = pathname.startsWith("/welcome");
  // Null until the server has answered: the defaults must not wipe the saved name.
  const appName = useAtomValue(primaryServerConfigAtom)?.settings.ghost.appName ?? null;
  useOnReconnect(refreshQuietly);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the look lives in files other programs write
  useEffect(() => {
    if (pathname !== "") refreshQuietly();
  }, [pathname]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- as above, while the page stays
  useEffect(() => {
    window.addEventListener("focus", refreshQuietly);
    const timer = settingUp ? setInterval(refreshQuietly, LIVE_MS) : undefined;
    return () => {
      window.removeEventListener("focus", refreshQuietly);
      clearInterval(timer);
    };
  }, [settingUp]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- copies the name to local storage for the next start; a new one reloads, so never during setup
  useEffect(() => {
    if (appName !== null && !settingUp) syncAppName(appName);
  }, [appName, settingUp]);
}
