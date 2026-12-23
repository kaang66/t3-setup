import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { chefAuswahl, chefWechsel } from "./ghostSettings.logic";

const model = (slug: string, isDefault = false) => ({
  slug,
  name: slug,
  isCustom: false,
  isDefault,
  capabilities: null,
});

const entry = (
  driverKind: string,
  slugs: ReadonlyArray<ReturnType<typeof model>>,
  usable = true,
): ProviderInstanceEntry =>
  ({
    instanceId: driverKind,
    driverKind,
    enabled: true,
    isAvailable: true,
    installed: true,
    // An agent that is installed but not signed in still lists its models.
    status: usable ? "ready" : "error",
    snapshot: { auth: { status: usable ? "authenticated" : "unauthenticated" } },
    models: slugs,
  }) as unknown as ProviderInstanceEntry;

describe("chefAuswahl", () => {
  it("picks a Grok model from Cursor, never another vendor's default", () => {
    const entries = [
      entry("cursor", [model("gpt-5", true), model("grok-4"), model("grok-4-fast")]),
    ];
    expect(chefAuswahl("grok", entries)).toEqual({ instanceId: "cursor", model: "grok-4" });
    expect(chefAuswahl("grok", entries, "grok-4-fast")?.model).toBe("grok-4-fast");
  });

  it("refuses to switch when the leading AI cannot run", () => {
    expect(chefAuswahl("grok", [entry("cursor", [model("gpt-5")])])).toBeNull();
    expect(chefAuswahl("grok", [entry("cursor", [model("grok-4")], false)])).toBeNull();
    expect(chefAuswahl("claude", [entry("cursor", [model("grok-4")])])).toBeNull();
  });

  it("takes Claude's default model", () => {
    const entries = [entry("claudeAgent", [model("claude-a"), model("claude-b", true)])];
    expect(chefAuswahl("claude", entries)).toEqual({
      instanceId: "claudeAgent",
      model: "claude-b",
    });
  });
});

describe("chefWechsel", () => {
  const claude = entry("claudeAgent", [model("claude-a"), model("claude-b", true)]);
  const chosen = {
    instanceId: claude.instanceId,
    model: "claude-a",
    options: [{ id: "effort", value: "high" }],
  };

  it("switches to Grok without touching the default model while Grok cannot run", () => {
    expect(chefWechsel("grok", [claude], chosen)).toEqual({ ghost: { modus: "grok" } });
    expect(chefWechsel("claude", [claude], chosen)).toEqual({ ghost: { modus: "claude" } });
  });

  it("moves the default model to a Grok that can run", () => {
    const entries = [claude, entry("cursor", [model("grok-4")])];
    expect(chefWechsel("grok", entries, chosen)).toEqual({
      ghost: { modus: "grok" },
      defaultModelSelection: { instanceId: "cursor", model: "grok-4" },
    });
  });
});
