// oxlint-disable effecttsgo/node-builtin-import -- one read of a small local file, like works.ts
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { GHOST_DICTATIONS_FILE, GhostDictation, GhostDictationsError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const NEWEST = 300;
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(GhostDictation));

/** The newest recordings first. A line cut short by a crash is left out. */
export const listDictations = (stateDir: string) =>
  Effect.tryPromise({
    try: () =>
      NodeFSP.readFile(NodePath.join(stateDir, GHOST_DICTATIONS_FILE), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        },
      ),
    catch: (cause) =>
      new GhostDictationsError({ message: "The dictations file could not be read.", cause }),
  }).pipe(
    Effect.map((lines) =>
      lines
        .split("\n")
        .flatMap((line) => Option.toArray(decodeLine(line)))
        .slice(-NEWEST)
        .toReversed(),
    ),
  );
