import type { GhostModus, ModelSelection } from "@t3tools/contracts";

import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";

/** The driver that leads in each mode. */
export const LEADER_DRIVERS = {
  claude: "claudeAgent",
  grok: "cursor",
  chatgpt: "codex",
  gemini: "antigravity",
} as const satisfies Record<GhostModus, string>;

export const LEADER_NAMES: Readonly<Record<GhostModus, string>> = {
  claude: "Claude",
  grok: "Grok",
  chatgpt: "ChatGPT",
  gemini: "Gemini",
};

/** Drivers that get a role, in the order the settings show them. */
export const GHOST_ROLLEN_TREIBER = ["claudeAgent", "codex", "antigravity", "cursor"] as const;
export type GhostRollenTreiber = (typeof GHOST_ROLLEN_TREIBER)[number];

const isGrokModel = (model: { readonly slug: string; readonly name?: string }) =>
  /grok/i.test(model.slug) || /grok/i.test(model.name ?? "");

/** Usable models of the leading driver; Cursor also offers non-Grok models, so those are left out. */
export function chefModelle(modus: GhostModus, entries: ReadonlyArray<ProviderInstanceEntry>) {
  const entry = entries.find(
    (candidate) =>
      candidate.driverKind === LEADER_DRIVERS[modus] &&
      candidate.installed &&
      isProviderInstancePickerReady(candidate),
  );
  if (!entry) return null;
  const models = modus === "grok" ? entry.models.filter(isGrokModel) : entry.models;
  return models.length === 0 ? null : { entry, models };
}

/**
 * What switching the mode saves. The mode always switches; the default model only follows when the
 * new leader can run and does not already have it, so a chosen Claude model survives a look at Grok.
 */
export function chefWechsel(
  modus: GhostModus,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  bisher: ModelSelection | null | undefined,
) {
  const auswahl = chefAuswahl(modus, entries, bisher?.model);
  const bleibt =
    auswahl === null ||
    (auswahl.instanceId === bisher?.instanceId && auswahl.model === bisher.model);
  return { ghost: { modus }, ...(bleibt ? {} : { defaultModelSelection: auswahl }) };
}

/** The selection a new chat starts with after switching, or null when that AI cannot run yet. */
export function chefAuswahl(
  modus: GhostModus,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  wunschModell?: string,
): ModelSelection | null {
  const found = chefModelle(modus, entries);
  if (!found) return null;
  const model =
    found.models.find((candidate) => candidate.slug === wunschModell) ??
    found.models.find((candidate) => candidate.isDefault && !candidate.isCustom) ??
    found.models.find((candidate) => !candidate.isCustom) ??
    found.models[0]!;
  return { instanceId: found.entry.instanceId, model: model.slug };
}
