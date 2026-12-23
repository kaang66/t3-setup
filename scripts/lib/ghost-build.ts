import { GHOST } from "@t3tools/shared/ghost";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { resolveWebIconOverrides } from "./brand-assets.ts";

interface PackageJson {
  readonly build: Record<string, unknown> & { readonly extraResources?: ReadonlyArray<unknown> };
}

interface MacConfig {
  readonly extendInfo: Record<string, unknown>;
  readonly protocols: ReadonlyArray<{ readonly name: string }>;
}

/** Gives the staged T3 Code package its own identity, so build-desktop-artifact.ts stays close to upstream. */
export function ghostPackageJson<T extends PackageJson>(packageJson: T) {
  const mac = packageJson.build.mac as MacConfig | undefined;
  return {
    ...packageJson,
    name: "t3-setup",
    description: GHOST.notice,
    homepage: "https://github.com/pingdotgg/t3code",
    author: "T3 Setup (unofficial)",
    build: {
      ...packageJson.build,
      appId: GHOST.appId,
      productName: GHOST.name,
      artifactName: "T3-Setup-${version}-${arch}.${ext}",
      copyright: "Source code: MIT License, Copyright (c) 2026 T3 Tools Inc.",
      // Without a feed the app has no app-update.yml, so a T3 Code release can never replace this app.
      publish: null,
      // Helpers and templates that scripts/ghost/build-helpers.sh or build-app-win.sh made.
      extraResources: [
        ...(packageJson.build.extraResources ?? []),
        {
          from: `${import.meta.dirname}/../../release/ghost-resources${packageJson.build.win ? "-win" : ""}`,
          to: "ghost",
        },
      ],
      ...(mac && {
        mac: {
          ...mac,
          extendInfo: Object.fromEntries(
            Object.entries(mac.extendInfo).map(([key, value]) => [
              key,
              typeof value === "string" ? value.replaceAll("T3 Code", GHOST.name) : value,
            ]),
          ),
          protocols: mac.protocols.map((protocol) =>
            protocol.name === "T3 Code"
              ? { ...protocol, name: GHOST.name, schemes: [GHOST.scheme] }
              : protocol,
          ),
        },
      }),
    },
  };
}

/** Renders every web icon from the one icon, replacing T3 Code's. */
export const applyGhostWebIcons = Effect.fn("applyGhostWebIcons")(function* (
  repoRoot: string,
  clientDirectory: string,
) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const source = path.join(repoRoot, GHOST.iconPng);
  for (const { targetRelativePath } of resolveWebIconOverrides(
    "production",
    path.join(repoRoot, clientDirectory),
  )) {
    const size = /apple-touch/.test(targetRelativePath)
      ? "180"
      : (/(\d+)x\d+\.png$/.exec(targetRelativePath)?.[1] ?? "32");
    const format = targetRelativePath.endsWith(".ico") ? "ico" : "png";
    yield* spawner.string(
      ChildProcess.make("sips", [
        "-s",
        "format",
        format,
        "-z",
        size,
        size,
        source,
        "--out",
        targetRelativePath,
      ]),
    );
  }
});
