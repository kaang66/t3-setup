import type { GhostLook } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

/** "own" is the look built from the user's pictures. index.html keeps a copy of ids and keys. */
export const GHOST_DESIGNS = ["plain", "own"] as const;
export type GhostDesign = (typeof GHOST_DESIGNS)[number];

const DESIGN_KEY = "ghost:design";
/** The look's colors, so the next start paints them before the server answers. */
const TOKENS_KEY = "ghost:look-tokens";

// The boot script has put the stored design on <html>, so the attribute is the one source.
const read = (): GhostDesign =>
  document.documentElement.dataset.ghostDesign === "own" ? "own" : "plain";

const listeners = new Set<() => void>();

function apply(design: GhostDesign) {
  document.documentElement.dataset.ghostDesign = design;
  for (const listener of listeners) listener();
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage is blocked: the look still holds until the window closes.
  }
}

export function setGhostDesign(design: GhostDesign) {
  store(DESIGN_KEY, design);
  apply(design);
}

function handleStorage(event: StorageEvent) {
  if (event.key === DESIGN_KEY) apply(event.newValue === "own" ? "own" : "plain");
}

if (typeof window !== "undefined") window.addEventListener("storage", handleStorage);
import.meta.hot?.dispose(() => window.removeEventListener("storage", handleStorage));

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useGhostDesign(): GhostDesign {
  return useSyncExternalStore(subscribe, read, () => "plain");
}

let shown: { revision: string; urls: ReadonlyArray<string> } | null = null;

/**
 * Puts a look on <html>. Pictures are fetched first and swapped in together, so a look an AI is
 * still working on changes in one step; its links are only good for an hour, the copies stay.
 */
export async function applyOwnLook(look: GhostLook, baseUrl: string): Promise<void> {
  if (shown?.revision === look.revision) return;
  const pictures = await Promise.all(
    Object.entries(look.images).map(async ([name, link]) => {
      const response = await fetch(new URL(link, baseUrl));
      if (!response.ok) throw new Error(`${name}: ${response.status}`);
      return [`--look-${name}`, URL.createObjectURL(await response.blob())] as const;
    }),
  );
  const root = document.documentElement.style;
  for (const property of Array.from(root)) {
    if (/^--(own|look)-/.test(property)) root.removeProperty(property);
  }
  for (const [property, value] of Object.entries(look.tokens)) root.setProperty(property, value);
  for (const [property, url] of pictures) root.setProperty(property, `url("${url}")`);

  const sheet =
    document.getElementById("own-look") ??
    document.head.appendChild(Object.assign(document.createElement("style"), { id: "own-look" }));
  // Limited to this look, so switching to the plain one is always a way out.
  sheet.textContent = `html.dark[data-ghost-design="own"]:not([data-theme-id]) {\n${look.css}\n}`;

  for (const url of shown?.urls ?? []) URL.revokeObjectURL(url);
  shown = { revision: look.revision, urls: pictures.map(([, url]) => url) };
  store(TOKENS_KEY, JSON.stringify(look.tokens));
}
