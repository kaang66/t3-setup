import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentId,
  GHOST_APP_NAME_MAX_LENGTH,
  type GhostFeatures,
  type GhostModus,
  type ThreadId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { GHOST } from "@t3tools/shared/ghost";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from "react";

import ghostFigure from "../assets/ghost-figure.png";
import { AgentsSection, WelcomeSection } from "../components/onboarding/WelcomePage";
import { useDesignChoice } from "../components/settings/GhostDesignPicker";
import { chefAuswahl, LEADER_NAMES } from "../components/settings/ghostSettings.logic";
import { Button, InlineButton } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SidebarInset } from "../components/ui/sidebar";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import readyLook from "../assets/ghost-design/ready-look.webp";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { dashboardSource } from "../dashboard/dashboardSource";
import { isElectron } from "../env";
import { useClientSettings, usePrimarySettings } from "../hooks/useSettings";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { useEnvironmentProviders } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { buildThreadRouteParams } from "../threadRoutes";
import { useOwnLookState } from "./ownLook";
import { readSetupPhoto, type SetupPhoto } from "./photo";
import {
  buildSteps,
  type BuildStep,
  pickLeader,
  readCalendar,
  type SetupChoices,
  type StepState,
  useSetupBuild,
} from "./setupBuild";
import { type SetupRun, useLookProgress, useSetupRun } from "./setupRun";

const LEADERS = Object.keys(LEADER_NAMES) as GhostModus[];
/** The agent each one runs in, where that goes by another name. */
const LEADER_AGENTS: Partial<Record<GhostModus, string>> = {
  grok: "Cursor",
  chatgpt: "Codex",
  gemini: "Antigravity",
};
const MAX_PHOTOS = 2;
/** What needs macOS; elsewhere it is neither offered nor on. */
const MAC_FEATURES = { calendar: false, voice: false, mac: false } satisfies Partial<GhostFeatures>;

/**
 * The first window of the app: everything is chosen on one page, then the app builds itself while
 * the user watches. Settings opens it again, `lookOnly` for just another look.
 */
export function SetupPage({
  environmentId,
  lookOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly lookOnly: boolean;
}) {
  const [run, setRun] = useSetupRun();
  const [steps, setSteps] = useState<ReadonlyMap<BuildStep, StepState> | null>(null);
  const building = run !== null || steps !== null;
  return (
    <SetupFrame>
      {building ? <BuildProgress run={run} steps={steps} onLeave={() => setRun(null)} /> : null}
      {/* Stays mounted until the build stands, so a failed one comes back filled in. */}
      {run === null ? (
        <div hidden={building}>
          <SetupForm
            environmentId={environmentId}
            lookOnly={lookOnly}
            onSteps={setSteps}
            onRun={setRun}
          />
        </div>
      ) : null}
    </SetupFrame>
  );
}

function SetupFrame({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Setup`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {isElectron ? <WorkspacePageHeader electron /> : null}
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 pt-10 pb-10 sm:pt-14">
            {children}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

/** The app's tag with its name punched in; long words get smaller so they stay on the plate. */
function NameTag({ name }: { readonly name: string }) {
  const longest = Math.max(4, ...name.split(/\s+/).map((word) => word.length));
  const style: CSSProperties = { fontSize: `${Math.min(24, 104 / longest)}cqw` };
  return (
    <div className="setup-tag max-sm:hidden" aria-hidden>
      <img src={ghostFigure} alt="" data-ghost-logo="figure" draggable={false} />
      <span style={style}>{name}</span>
    </div>
  );
}

function SetupForm({
  environmentId,
  lookOnly,
  onSteps,
  onRun,
}: {
  readonly environmentId: EnvironmentId;
  readonly lookOnly: boolean;
  readonly onSteps: (steps: ReadonlyMap<BuildStep, StepState> | null) => void;
  readonly onRun: (run: SetupRun) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const saved = usePrimarySettings((settings) => settings.ghost);
  const currentModel = usePrimarySettings((settings) => settings.defaultModelSelection);
  const firstRun = useClientSettings((settings) => settings.onboardingCompletedAt) === null;
  const entries = deriveProviderInstanceEntries(useEnvironmentProviders().get(environmentId) ?? []);
  const { pick } = useDesignChoice();
  const build = useSetupBuild(environmentId);
  const onMac =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment.platform.os ===
    "darwin";

  const [draft, setDraft] = useState<Partial<Omit<SetupChoices, "features">>>({});
  const [switched, setSwitched] = useState<Partial<GhostFeatures>>({});
  const photos = draft.photos ?? [];
  const choices: SetupChoices = {
    appName: draft.appName ?? saved.appName,
    ownerName: draft.ownerName ?? saved.ownerName,
    about: draft.about ?? "",
    leaders: draft.leaders ?? saved.leaders,
    features: { ...saved.features, ...switched, ...(onMac ? {} : MAC_FEATURES) },
    photos,
    wish: draft.wish ?? "",
    // Later the look belongs to the user: saving the setup again must not replace it unasked.
    readyLook: draft.readyLook ?? (firstRun && !lookOnly),
  };
  const change = (next: typeof draft) => setDraft((current) => ({ ...current, ...next }));

  const leader = pickLeader(choices.leaders, saved.modus, entries);
  const missing =
    leader === null
      ? gt`Sign in to one of the AIs that lead first.`
      : lookOnly && !choices.readyLook && photos.length === 0
        ? gt`Add a picture first.`
        : null;

  const start = () => {
    let steps: ReadonlyMap<BuildStep, StepState> = new Map(
      buildSteps(choices, lookOnly).map((step) => [step, { state: "todo" }]),
    );
    onSteps(steps);
    build({
      choices,
      lookOnly,
      currentLeader: saved.modus,
      currentModel,
      entries,
      hasNightShift: !firstRun && saved.features.report,
      onStep: (step, state) => {
        steps = new Map(steps).set(step, state);
        onSteps(steps);
      },
      onDrafted: () => pick("own"),
    }).then(onRun, (error: unknown) => {
      onSteps(null);
      toastManager.add({
        type: "error",
        title: gt`The setup stopped`,
        description: error instanceof Error ? error.message : String(error),
        timeout: 0,
      });
    });
  };

  return (
    <>
      <div className="flex items-start justify-between gap-8">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            {lookOnly ? <T>A new look</T> : firstRun ? <T>Make it yours</T> : <T>Setup</T>}
          </h1>
          <p className="mt-1 max-w-[52ch] text-sm text-muted-foreground">
            {lookOnly ? (
              <T>The look you have now is kept in the folder Look/earlier.</T>
            ) : (
              <T>Choose here, then the app builds itself. You can change everything later.</T>
            )}
          </p>
          {lookOnly ? null : <NameFields choices={choices} change={change} askAbout={firstRun} />}
        </div>
        {lookOnly ? null : <NameTag name={choices.appName.trim() || GHOST.name} />}
      </div>

      <div className="mt-8 border-t border-border/60">
        {lookOnly ? null : (
          <>
            <AgentsSection
              environmentId={environmentId}
              headline={false}
              label=""
              isPrimary
              setupInstanceId={undefined}
              onImportSourceEnabled={() => undefined}
            />
            <WelcomeSection title={gt`Who leads`}>
              <ToggleGroup
                multiple
                aria-label={gt`Who leads`}
                value={[...choices.leaders]}
                onValueChange={(next) => {
                  const leaders = LEADERS.filter((candidate) => next.includes(candidate));
                  if (leaders.length > 0) change({ leaders });
                }}
              >
                {LEADERS.map((candidate) => (
                  <Toggle key={candidate} value={candidate}>
                    {LEADER_NAMES[candidate]}
                  </Toggle>
                ))}
              </ToggleGroup>
              <p className="mt-2 text-sm text-muted-foreground">
                <T>
                  This one plans and hands work to the others. Pick several and you can switch
                  between them on the home page.
                </T>
              </p>
              {choices.leaders
                .filter((candidate) => chefAuswahl(candidate, entries) === null)
                .map((candidate) => (
                  <p key={candidate} className="mt-1 text-sm">
                    {gt`${{ name: LEADER_NAMES[candidate] }} is not ready yet: set up ${{ agent: LEADER_AGENTS[candidate] ?? LEADER_NAMES[candidate] }} above.`}
                  </p>
                ))}
            </WelcomeSection>
            <WelcomeSection title={gt`What it does`}>
              <FeatureRows
                features={choices.features}
                onMac={onMac}
                onChange={(next) => setSwitched((current) => ({ ...current, ...next }))}
              />
            </WelcomeSection>
          </>
        )}
        <WelcomeSection title={gt`Look`}>
          <p className="max-w-[56ch] pt-2.5 text-sm">
            <T>Use my design as it is, or make your own from pictures you like.</T>
          </p>
          <ToggleGroup
            aria-label={gt`Look`}
            className="mt-3"
            value={[choices.readyLook ? "ready" : "own"]}
            onValueChange={(next) => {
              if (next[0] !== undefined) change({ readyLook: next[0] === "ready" });
            }}
          >
            <Toggle value="ready">
              <T>Use my design</T>
            </Toggle>
            <Toggle value="own">
              <T>Make your own</T>
            </Toggle>
          </ToggleGroup>
          {choices.readyLook ? (
            <figure className="mt-4 mb-2 max-w-lg">
              <img
                src={readyLook}
                alt={gt`The home page in this design: a banknote on black leather`}
                className="w-full border border-border/60"
              />
              <figcaption className="mt-2 text-sm text-muted-foreground">
                <T>It is on right away. You can still change it or build your own later.</T>
              </figcaption>
            </figure>
          ) : (
            <LookFields
              photos={photos}
              onPhotos={(update) =>
                setDraft((current) => ({
                  ...current,
                  photos: update(current.photos ?? []).slice(0, MAX_PHOTOS),
                }))
              }
              wish={choices.wish}
              onWish={(wish) => change({ wish })}
            />
          )}
        </WelcomeSection>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
        {missing === null ? null : <p className="text-sm text-muted-foreground">{missing}</p>}
        {firstRun ? null : (
          <InlineButton tone="muted" onClick={() => void navigate({ to: "/" })}>
            <T>Cancel</T>
          </InlineButton>
        )}
        <Button disabled={missing !== null} onClick={start}>
          {lookOnly ? (
            <T>Build the look</T>
          ) : firstRun ? (
            <T>Build my app</T>
          ) : (
            <T>Save and build</T>
          )}
        </Button>
      </div>
      <p className="mt-10 text-xs text-muted-foreground/80">
        {gt`Unofficial: built on the open source of ${{ upstream: "T3 Code" }} by a private person, not made or supported by its team.`}
      </p>
    </>
  );
}

function NameFields({
  choices,
  change,
  askAbout,
}: {
  readonly choices: SetupChoices;
  readonly change: (next: Partial<Omit<SetupChoices, "features">>) => void;
  readonly askAbout: boolean;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <div className="mt-6 grid max-w-md gap-4">
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-app`} className="text-sm">
          <T>What should the app be called?</T>
        </label>
        <Input
          id={`${id}-app`}
          autoFocus={askAbout}
          maxLength={GHOST_APP_NAME_MAX_LENGTH}
          value={choices.appName}
          onChange={(event) => change({ appName: event.target.value })}
        />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-owner`} className="text-sm">
          <T>And what should it call you?</T>
        </label>
        <Input
          id={`${id}-owner`}
          value={choices.ownerName}
          onChange={(event) => change({ ownerName: event.target.value })}
        />
      </div>
      {askAbout ? (
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-about`} className="text-sm">
            <T>
              What should it know about you?{" "}
              <span className="text-muted-foreground">Only if you like.</span>
            </T>
          </label>
          <Textarea
            id={`${id}-about`}
            rows={2}
            maxLength={4000}
            placeholder={gt`What you do, what you are working on, how you like answers`}
            value={choices.about}
            onChange={(event) => change({ about: event.target.value })}
          />
        </div>
      ) : null}
    </div>
  );
}

function FeatureRows({
  features,
  onMac,
  onChange,
}: {
  readonly features: GhostFeatures;
  readonly onMac: boolean;
  readonly onChange: (next: Partial<GhostFeatures>) => void;
}) {
  const gt = useGT();
  const id = useId();
  const rows: ReadonlyArray<readonly [keyof GhostFeatures, string, string]> = [
    [
      "memory",
      gt({ context: "what the assistant remembers" })`Memory`,
      gt`Keeps what matters in a folder of plain notes, so you say it once.`,
    ],
    [
      "report",
      gt`Morning report`,
      gt`Works at 4 a.m. and has one page ready. Your computer must be on.`,
    ],
    ["calendar", gt`Calendar`, gt`Shows the Calendar app of this Mac. macOS asks once.`],
    [
      "voice",
      gt`Voice`,
      gt`Press fn and speak, the text appears where you type. fn and M records a meeting.`,
    ],
    [
      "health",
      gt`Health`,
      gt`Steps, sleep and pulse from your iPhone. A chat helps you connect it.`,
    ],
    ["mac", gt`Control this Mac`, gt`May click and type in your other apps. macOS asks twice.`],
  ];
  return (
    <ul className="grid gap-3 py-2">
      {rows
        .filter(([key]) => onMac || !(key in MAC_FEATURES))
        .map(([key, title, detail]) => (
          <li key={key} className="flex items-start justify-between gap-6">
            <label htmlFor={`${id}-${key}`} className="min-w-0 text-sm">
              {title}
              <span className="block text-muted-foreground">{detail}</span>
            </label>
            <Switch
              id={`${id}-${key}`}
              className="mt-0.5"
              checked={features[key]}
              onCheckedChange={(on) => onChange({ [key]: on })}
            />
          </li>
        ))}
    </ul>
  );
}

function LookFields({
  photos,
  onPhotos,
  wish,
  onWish,
}: {
  readonly photos: ReadonlyArray<SetupPhoto>;
  readonly onPhotos: (update: (photos: ReadonlyArray<SetupPhoto>) => SetupPhoto[]) => void;
  readonly wish: string;
  readonly onWish: (wish: string) => void;
}) {
  const gt = useGT();
  const id = useId();
  const [over, setOver] = useState(false);

  const add = async (files: Iterable<File>) => {
    for (const file of [...files].slice(0, MAX_PHOTOS)) {
      try {
        const photo = await readSetupPhoto(file);
        // With both places taken a new picture replaces the last one.
        onPhotos((current) => [...current.slice(0, MAX_PHOTOS - 1), photo]);
      } catch {
        toastManager.add({
          type: "error",
          title: gt`This picture cannot be read`,
          description: gt`Save it as JPEG or PNG and try again.`,
        });
      }
    }
  };
  const paste = useEffectEvent((event: ClipboardEvent) => {
    const files = [...(event.clipboardData?.files ?? [])].filter((file) =>
      file.type.startsWith("image/"),
    );
    if (files.length === 0) return;
    event.preventDefault();
    void add(files);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a picture is pasted into the page, with no field focused
  useEffect(() => {
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, []);

  return (
    <div
      className="py-2"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void add(event.dataTransfer.files);
      }}
    >
      <p className="max-w-[56ch] text-sm">
        <T>
          Paste one or two pictures you really like. The app gets its stage, colors, figure and icon
          from them.
        </T>
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        {photos.map((photo, index) => (
          <figure key={photo.base64.slice(-64)} className="setup-photo">
            <img src={`data:${photo.mimeType};base64,${photo.base64}`} alt={gt`Your picture`} />
            <figcaption className="mt-1">
              <InlineButton
                tone="muted"
                onClick={() => onPhotos((current) => current.filter((_, place) => place !== index))}
              >
                <T>Remove</T>
              </InlineButton>
            </figcaption>
          </figure>
        ))}
        {photos.length < MAX_PHOTOS ? (
          <label
            className="setup-photo grid cursor-pointer place-items-center px-3 text-center text-sm focus-within:outline-2 focus-within:outline-ring"
            data-empty=""
            data-over={over ? "" : undefined}
          >
            {photos.length === 0 ? <T>Paste, drop or choose</T> : <T>One more, if you like</T>}
            <input
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(event) => {
                void add(event.target.files ?? []);
                event.target.value = "";
              }}
            />
          </label>
        ) : null}
      </div>
      {photos.length > 0 ? (
        <div className="mt-12 grid max-w-md gap-1.5">
          <label htmlFor={`${id}-wish`} className="text-sm">
            <T>
              How should it feel?{" "}
              <span className="text-muted-foreground">Empty leaves it to the AI.</span>
            </T>
          </label>
          <Input
            id={`${id}-wish`}
            maxLength={1000}
            value={wish}
            onChange={(event) => onWish(event.target.value)}
          />
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          <T>Without a picture the app stays plain. You can add one any time.</T>
        </p>
      )}
      <p className="mt-3 text-xs text-muted-foreground/80">
        <T>
          The pictures stay on this computer. Only the AI that builds the look gets to see them.
        </T>
      </p>
    </div>
  );
}

function BuildProgress({
  run,
  steps,
  onLeave,
}: {
  readonly run: SetupRun | null;
  /** Null after a reload, when only the look can still be open. */
  readonly steps: ReadonlyMap<BuildStep, StepState> | null;
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const appName = usePrimarySettings((settings) => settings.ghost.appName) || GHOST.name;
  const progress = useLookProgress(run);
  const look = useOwnLookState();
  const [calendar, setCalendar] = useState<StepState | null>(null);
  const [restarting, setRestarting] = useState(false);

  const setUp = run !== null;
  const lookOpen = progress === "working" || progress === "waiting";
  const finished = setUp && !lookOpen;

  const names: Record<BuildStep, string> = {
    folder: gt`Folder and memory`,
    report: gt`Morning report`,
    calendar: gt`Calendar`,
    look: gt`Look`,
    health: gt`Health`,
  };
  const shown = new Map<BuildStep, StepState>(steps ?? []);
  if (calendar !== null) shown.set("calendar", calendar);

  const chatLink = (threadId: ThreadId, label: string) => (
    <InlineButton
      render={
        <Link
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(scopeThreadRef(run!.environmentId, threadId))}
        />
      }
    >
      {label}
    </InlineButton>
  );

  const lookLine = (state: StepState | undefined): ReactNode => {
    if (state?.state === "failed") return state.reason;
    const done = look?.name ? gt`Done: “${{ name: look.name }}”` : gt`Done`;
    if (state?.state === "done") return done;
    if (run === null || progress === "none") {
      return state?.state === "working" ? gt`First draft from your pictures…` : gt`Waiting`;
    }
    const threadId = run.lookThreadId!;
    if (progress === "working") {
      return (
        <>
          <T>The draft is on. Now the AI works on it, that takes a while.</T>{" "}
          {chatLink(threadId, gt`Watch`)}
        </>
      );
    }
    if (progress === "waiting") {
      return (
        <>
          <T>The AI needs an answer from you.</T> {chatLink(threadId, gt`Open the chat`)}
        </>
      );
    }
    if (progress === "stopped") {
      return (
        <>
          <T>The AI stopped early. What it made so far is on.</T>{" "}
          {chatLink(threadId, gt`Open the chat`)}
        </>
      );
    }
    return done;
  };

  const line = (step: BuildStep, state: StepState): ReactNode => {
    if (step === "look") return lookLine(state);
    if (step === "health" && state.state === "done" && run?.healthThreadId) {
      return (
        <>
          <T>Needs your iPhone for two minutes.</T> {chatLink(run.healthThreadId, gt`Connect it`)}
        </>
      );
    }
    if (state.state === "failed") {
      return (
        <>
          {state.reason}{" "}
          {step === "calendar" ? (
            <InlineButton
              onClick={() => {
                setCalendar({ state: "working" });
                readCalendar().then(
                  () => setCalendar({ state: "done" }),
                  (error: unknown) =>
                    setCalendar({
                      state: "failed",
                      reason: error instanceof Error ? error.message : String(error),
                    }),
                );
              }}
            >
              <T>Try again</T>
            </InlineButton>
          ) : null}
        </>
      );
    }
    if (state.state === "done") return step === "report" ? gt`Comes every morning` : gt`Done`;
    if (state.state === "todo") return gt`Waiting`;
    return step === "calendar" ? gt`macOS may ask for permission now` : gt`Working…`;
  };

  const leave = () => {
    onLeave();
    void navigate({ to: "/" });
  };
  const finish = () => {
    setRestarting(true);
    // The server restarts the app under its new name; where it cannot, there is nothing to wait for.
    dashboardSource.rebrand().then(
      ({ appPath }) => {
        if (appPath === null) leave();
        else onLeave();
      },
      (error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`The app keeps its old name`,
          description: error instanceof Error ? error.message : String(error),
          timeout: 0,
        });
        leave();
      },
    );
  };

  const rows: ReadonlyArray<readonly [BuildStep, StepState]> =
    shown.size > 0 ? [...shown] : run?.lookThreadId ? [["look", { state: "working" }]] : [];

  return (
    <div className="flex flex-1 items-start justify-between gap-8">
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold tracking-tight" aria-live="polite">
          {finished ? (
            <T>
              <Var>{appName}</Var> is ready
            </T>
          ) : (
            <T>
              Building <Var>{appName}</Var>
            </T>
          )}
        </h1>
        <p className="mt-1 max-w-[52ch] text-sm text-muted-foreground">
          {restarting ? (
            <T>The app closes and comes back under its own name.</T>
          ) : finished ? (
            <T>One restart gives the app its name and icon. It takes a few seconds.</T>
          ) : setUp ? (
            <T>Everything else works already. Leave this open or go ahead and use it.</T>
          ) : (
            <T>Leave the window open.</T>
          )}
        </p>
        <dl className="mt-8 border-t border-border/60">
          {rows.map(([step, state]) => (
            <div
              key={step}
              className="grid gap-x-10 border-b border-border/60 py-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]"
            >
              <dt>{names[step]}</dt>
              <dd className="min-w-0 text-muted-foreground wrap-anywhere">{line(step, state)}</dd>
            </div>
          ))}
        </dl>
        {finished ? (
          <p className="mt-6 max-w-[56ch] text-sm text-muted-foreground">
            <T>
              Mail works through your own Claude account: connect Gmail or Outlook on claude.ai
              under Settings, Connectors, and the report and every chat can read it.
            </T>
          </p>
        ) : null}
        {setUp ? (
          <div className="mt-6 flex items-center gap-4">
            {finished ? (
              <Button disabled={restarting} onClick={finish}>
                {restarting ? <T>Restarting…</T> : <T>Restart and start</T>}
              </Button>
            ) : (
              <Button variant="outline" onClick={() => void navigate({ to: "/" })}>
                <T>Use it already</T>
              </Button>
            )}
          </div>
        ) : null}
      </div>
      <NameTag name={appName} />
    </div>
  );
}
