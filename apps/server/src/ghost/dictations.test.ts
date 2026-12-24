// oxlint-disable effecttsgo/node-builtin-import -- fixtures on disk
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { GHOST_DICTATIONS_FILE } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { listDictations } from "./dictations.ts";

it.effect("lists the newest dictation first and skips a broken line", () =>
  Effect.gen(function* () {
    const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ghost-dictations-"));
    expect(yield* listDictations(folder)).toEqual([]);
    const first = { at: "2026-12-24T15:00:00.000Z", text: "eins" };
    const second = { at: "2026-12-24T15:01:00.000Z", text: "zwei\nZeilen" };
    NodeFS.writeFileSync(
      NodePath.join(folder, GHOST_DICTATIONS_FILE),
      `${JSON.stringify(first)}\n{"at":"2026\n${JSON.stringify(second)}\n`,
    );
    expect(yield* listDictations(folder)).toEqual([second, first]);
    NodeFS.rmSync(folder, { recursive: true });
  }),
);
