import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { type GhostDesign, setGhostDesign, useGhostDesign } from "../../ghostDesign";
import { useTheme } from "../../hooks/useTheme";
import { getThemeDefinition, resolveThemeHalf } from "../../themePalette";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** The look in use, null under another theme, and how to change it. */
export function useDesignChoice() {
  const design = useGhostDesign();
  const { theme, themeHalves, resolvedTheme, setTheme, setAppearanceMode } = useTheme();
  const isStandard =
    getThemeDefinition(resolveThemeHalf(theme, themeHalves, resolvedTheme)) === null;
  // Under another theme no look shows, and the own one has no light side.
  const shown: GhostDesign | null = !isStandard
    ? null
    : resolvedTheme === "dark"
      ? design
      : "plain";

  const pick = (next: GhostDesign) => {
    setGhostDesign(next);
    if (!isStandard) setTheme("system");
    if (next === "own" && resolvedTheme !== "dark") setAppearanceMode("dark");
  };

  return { shown, pick };
}

/** Switches between the user's own look and the plain one; building a look happens in the setup. */
export function GhostDesignPicker() {
  const gt = useGT();
  const navigate = useNavigate();
  const { shown, pick } = useDesignChoice();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        aria-label={gt`Look`}
        value={shown === null ? [] : [shown]}
        onValueChange={(next) => {
          if (next[0] === "own" || next[0] === "plain") pick(next[0]);
        }}
      >
        <Toggle value="own">
          <T>Mine</T>
        </Toggle>
        <Toggle value="plain">
          <T>Plain</T>
        </Toggle>
      </ToggleGroup>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void navigate({ to: "/welcome", search: { step: "look" } })}
      >
        <T>Build a new look</T>
      </Button>
    </div>
  );
}
