import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type GhostFeatures,
  type GhostModus,
  type ModelSelection,
  ScheduledTaskId,
} from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";

import { chefAuswahl, chefModelle, chefWechsel } from "../components/settings/ghostSettings.logic";
import { dashboardSource } from "../dashboard/dashboardSource";
import { useAssistantChat } from "../dashboard/useAssistantChat";
import { completeOnboarding } from "../onboarding/firstRun";
import type { ProviderInstanceEntry } from "../providerInstances";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { refreshOwnLook } from "./ownLook";
import type { SetupPhoto } from "./photo";
import type { SetupRun } from "./setupRun";

export interface SetupChoices {
  readonly appName: string;
  readonly ownerName: string;
  readonly about: string;
  readonly leaders: ReadonlyArray<GhostModus>;
  readonly features: GhostFeatures;
  readonly photos: ReadonlyArray<SetupPhoto>;
  readonly wish: string;
  /** The finished look the app ships with, instead of one from the photos. */
  readonly readyLook: boolean;
}

export type BuildStep = "folder" | "report" | "calendar" | "look" | "health";
export type StepState =
  | { readonly state: "todo" | "working" | "done" }
  | { readonly state: "failed"; readonly reason: string };

const NIGHT_SHIFT_ID = ScheduledTaskId.make("own-night-shift");
const NIGHT_SHIFT_AT = "04:00";

const lookPrompt = (wish: string) =>
  [
    "Build the look of this app from my pictures. Read .claude/skills/look/SKILL.md first and follow it.",
    "The originals are in Look/photos, a first draft is already in Look and I can see it right now. Take it from there to the best result you can reach.",
    wish ? `What I said about it: ${wish}` : "I left the taste to you.",
    "I am watching it change. Do not ask me anything, decide yourself, and check your work with `look preview` before you call it finished.",
  ].join("\n\n");

const HEALTH_PROMPT =
  "Connect the Health app of my iPhone with the home page. Read .claude/skills/phone-health/SKILL.md and walk me through it, one step at a time.";

/** The AI that leads: the one leading now if it was kept and can run, else the first that can. */
export function pickLeader(
  leaders: ReadonlyArray<GhostModus>,
  current: GhostModus,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): GhostModus | null {
  const ready = leaders.filter((leader) => chefAuswahl(leader, entries) !== null);
  return ready.includes(current) ? current : (ready[0] ?? null);
}

/** Pictures need the best eye there is: Claude's Opus when it can run, else whoever leads. */
export function pickLookBuilder(
  leader: GhostModus,
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ModelSelection | null {
  const claude = chefModelle("claude", entries);
  const opus =
    claude?.models.find((model) => model.slug.startsWith("claude-opus-5-6")) ??
    claude?.models.find((model) => model.slug.includes("opus"));
  if (claude && opus) return { instanceId: claude.entry.instanceId, model: opus.slug };
  return chefAuswahl(leader, entries);
}

export function buildSteps(choices: SetupChoices, lookOnly: boolean): BuildStep[] {
  if (lookOnly) return ["look"];
  const { features, photos, readyLook } = choices;
  return [
    "folder",
    ...(features.report ? (["report"] as const) : []),
    ...(features.calendar ? (["calendar"] as const) : []),
    ...(readyLook || photos.length > 0 ? (["look"] as const) : []),
    ...(features.health ? (["health"] as const) : []),
  ];
}

/** Does everything the setup window promises, up to the look, which its own chat goes on building. */
export function useSetupBuild(environmentId: EnvironmentId) {
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    reportFailure: false,
  });
  const chat = useAssistantChat(environmentId);

  const valueOf = async <A, E>(result: AtomCommandResult<A, E>): Promise<A> => {
    if (result._tag === "Success") return result.value;
    throw new Error(atomCommandFailureMessage(result, await getMessages()));
  };

  return async (input: {
    readonly choices: SetupChoices;
    readonly lookOnly: boolean;
    readonly currentLeader: GhostModus;
    readonly currentModel: ModelSelection | null;
    readonly entries: ReadonlyArray<ProviderInstanceEntry>;
    /** The night shift exists, so switching the report off has to pause it. */
    readonly hasNightShift: boolean;
    readonly onStep: (step: BuildStep, state: StepState) => void;
    readonly onDrafted: () => void;
  }): Promise<SetupRun> => {
    const { choices, lookOnly, entries, onStep } = input;
    const m = await getMessages();
    const leader = pickLeader(choices.leaders, input.currentLeader, entries);
    if (leader === null) throw new Error(m(msg("Sign in to one of the AIs that lead first.")));
    const selection = chefAuswahl(leader, entries, input.currentModel?.model)!;

    /** One part that fails leaves the rest standing; only the folder is needed by all. */
    const attempt = async <A>(step: BuildStep, run: () => Promise<A>): Promise<A | null> => {
      onStep(step, { state: "working" });
      try {
        const value = await run();
        onStep(step, { state: "done" });
        return value;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        onStep(step, { state: "failed", reason });
        return null;
      }
    };

    if (!lookOnly) {
      await valueOf(
        await updateSettings({
          environmentId,
          input: {
            patch: {
              ...chefWechsel(leader, entries, input.currentModel),
              ghost: {
                modus: leader,
                leaders: [...choices.leaders],
                appName: choices.appName.trim(),
                ownerName: choices.ownerName.trim(),
                features: choices.features,
              },
            },
          },
        }),
      );
    }

    const first = lookOnly ? "look" : "folder";
    onStep(first, { state: "working" });
    const { drafted } = await dashboardSource.prepare({
      about: choices.about,
      photos: choices.readyLook ? [] : [...choices.photos],
      wish: choices.wish,
      readyLook: choices.readyLook,
    });
    if (!lookOnly) onStep("folder", { state: "done" });
    if (drafted) {
      await refreshOwnLook();
      input.onDrafted();
      if (choices.readyLook) onStep("look", { state: "done" });
    }

    const projectId = await chat.project(environmentId);
    const { features } = choices;
    if (!lookOnly && (features.report || input.hasNightShift)) {
      const save = async () => {
        await valueOf(
          await upsertTask({
            environmentId,
            input: {
              id: NIGHT_SHIFT_ID,
              title: m(msg("Night shift")),
              prompt:
                "Do the night shift. Read .claude/skills/night-shift/SKILL.md and follow it to the written report.",
              enabled: features.report,
              schedule: { type: "fixed_time", timeOfDay: NIGHT_SHIFT_AT },
              projectId,
              workspaceStrategy: { type: "root" },
              modelSelection: selection,
              runtimeMode: "full-access",
              interactionMode: "default",
            },
          }),
        );
      };
      await (features.report ? attempt("report", save) : save());
    }

    let look: SetupRun["lookThreadId"] = null;
    if (drafted && !choices.readyLook) {
      const builder = pickLookBuilder(leader, entries) ?? selection;
      onStep("look", { state: "working" });
      try {
        const started = await chat.start({
          projectId,
          title: m(msg("Look")),
          text: lookPrompt(choices.wish.trim()),
          modelSelection: builder,
        });
        look = started.threadId;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        onStep("look", { state: "failed", reason });
      }
    }

    const health =
      !lookOnly && features.health
        ? await attempt("health", () =>
            chat.start({
              projectId,
              title: m(msg("Connect iPhone")),
              text: HEALTH_PROMPT,
              modelSelection: selection,
            }),
          )
        : null;

    // Last, because macOS may ask for permission here and the rest should not wait for that.
    if (!lookOnly && features.calendar) await attempt("calendar", readCalendar);

    await completeOnboarding();
    return { environmentId, lookThreadId: look, healthThreadId: health?.threadId ?? null };
  };
}

/** Asks macOS for the calendar if needed; throws what stands in the way. */
export async function readCalendar(): Promise<void> {
  const { sources } = await dashboardSource.refresh();
  const calendar = sources.find((source) => source.id === "calendar");
  if (calendar?.state !== "ok") {
    const m = await getMessages();
    throw new Error(calendar?.detail ?? m(msg("The calendar could not be read.")));
  }
}
