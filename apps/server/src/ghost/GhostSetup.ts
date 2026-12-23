import {
  type GhostRebrandResult,
  GhostSetupError,
  type GhostSetupInput,
  type GhostSetupResult,
} from "@t3tools/contracts";
import { GHOST } from "@t3tools/shared/ghost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as ServerSettings from "../serverSettings.ts";
import { ghostHome } from "./home.ts";
import { type LookFiles, readLook } from "./look.ts";
import {
  draftLook,
  rebrand,
  takeReadyLook,
  writeAssistantFolder,
  writeLookCommand,
  writeMacControl,
} from "./setup.ts";

export class GhostSetup extends Context.Service<
  GhostSetup,
  {
    /** Creates the assistant folder and, if asked for, the shipped look or a first one from photos. */
    readonly prepare: (input: GhostSetupInput) => Effect.Effect<GhostSetupResult, GhostSetupError>;
    /** Null while there is no look; the pictures are paths the caller signs. */
    readonly look: Effect.Effect<LookFiles | null, GhostSetupError>;
    /** Restarts the app under the name from the settings. */
    readonly rebrand: Effect.Effect<GhostRebrandResult, GhostSetupError>;
  }
>()("t3/ghost/GhostSetup") {}

const step = <A>(fallback: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new GhostSetupError({
        message: cause instanceof Error && cause.message.trim() ? cause.message : fallback,
        cause,
      }),
  });

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  // Two setups at once would move each other's files.
  const slot = yield* Semaphore.make(1);
  const chosen = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.ghost),
    Effect.mapError(
      (cause) => new GhostSetupError({ message: "Could not read the settings.", cause }),
    ),
  );

  const setMacControl = Effect.fnUntraced(function* (on: boolean, ask: boolean) {
    if (on) {
      yield* step("Could not install Mac control.", () => writeMacControl(ghostHome(), ask));
    }
    yield* serverSettings
      .updateSettings({
        mcpServers: {
          "mac-control": on
            ? {
                enabled: true,
                transport: {
                  type: "stdio",
                  command: "/bin/sh",
                  args: [`${ghostHome()}/.tools/mac-control.sh`],
                  env: [],
                },
              }
            : null,
        },
      })
      .pipe(
        Effect.mapError(
          (cause) => new GhostSetupError({ message: "Could not save Mac control.", cause }),
        ),
      );
  });
  // The app may have moved since the tool was written.
  yield* chosen.pipe(
    Effect.flatMap(({ features }) => (features.mac ? setMacControl(true, false) : Effect.void)),
    Effect.catchCause((cause) => Effect.logWarning("Mac control is not up to date", { cause })),
    Effect.forkScoped,
  );

  yield* step("Could not write the look command.", () => writeLookCommand(ghostHome())).pipe(
    Effect.catchCause((cause) => Effect.logWarning("The look tool is not up to date", { cause })),
    Effect.forkScoped,
  );

  return GhostSetup.of({
    prepare: Effect.fn("GhostSetup.prepare")(
      function* (input) {
        const settings = yield* chosen;
        const home = ghostHome();
        yield* step("Could not create the assistant folder.", () =>
          writeAssistantFolder(home, settings, input.about.trim()),
        );
        yield* setMacControl(settings.features.mac, true);
        const drafted = input.readyLook || input.photos.length > 0;
        if (input.readyLook) {
          yield* step("Could not put on the look.", () => takeReadyLook(home));
        } else if (drafted) {
          const initial = [...(settings.appName || settings.ownerName || "A")][0]!.toUpperCase();
          yield* step("Could not build a look from these pictures.", () =>
            draftLook(home, { photos: input.photos, wish: input.wish.trim() }, initial),
          );
        }
        return { home, drafted };
      },
      (effect) => slot.withPermits(1)(effect),
    ),
    look: step("Could not read the look.", () => readLook(`${ghostHome()}/Look`)).pipe(
      Effect.withSpan("GhostSetup.look"),
    ),
    rebrand: chosen.pipe(
      Effect.flatMap((settings) =>
        step("Could not rename the app.", () =>
          rebrand(ghostHome(), settings.appName || GHOST.name),
        ),
      ),
      Effect.map((appPath) => ({ appPath })),
      slot.withPermits(1),
      Effect.withSpan("GhostSetup.rebrand"),
    ),
  });
});

export const layer = Layer.effect(GhostSetup, make);
