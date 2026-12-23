import * as NodeUtil from "node:util";

import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TerminalToolkit } from "./tools.ts";

const MAX_HISTORY_BYTES = 256_000;

/** The last lines as they look on screen: no color codes, and only the final state of a redrawn line. */
export function terminalText(history: string, lines: number): string {
  return (
    NodeUtil.stripVTControlCharacters(history)
      // Also "\r\r\n", and a progress line that ends in "\r" before its line break.
      .replace(/\r+(\n|$)/g, "$1")
      .split("\n")
      .map((line) => line.slice(line.lastIndexOf("\r") + 1).trimEnd())
      .join("\n")
      .trimEnd()
      .split("\n")
      .slice(-lines)
      .join("\n")
  );
}

export const layer = McpToolAccess.toLayer(TerminalToolkit, {
  terminal_read: McpToolAccess.readsAsCaller(({ terminalId, lines }) =>
    Effect.gen(function* () {
      const { thread } = yield* McpInvocationContext.requireThreadScope(
        yield* McpInvocationContext.McpInvocationContext,
        "terminal_read",
      );
      const manager = yield* TerminalManager.TerminalManager;
      const own = (yield* manager.listMetadata)
        .filter((terminal) => terminal.threadId === thread.threadId)
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const terminals = own.map((terminal) => ({
        terminalId: terminal.terminalId,
        label: terminal.label,
        cwd: terminal.cwd,
        running: terminal.hasRunningSubprocess,
      }));
      const target =
        terminalId === undefined ? own[0] : own.find((tab) => tab.terminalId === terminalId);
      if (target === undefined) {
        if (terminalId === undefined) return { terminals };
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `This thread has no terminal ${terminalId}.`,
        });
      }
      let history = "";
      const stop = yield* manager
        .observeStream(
          {
            threadId: target.threadId,
            terminalId: target.terminalId,
            maxHistoryBytes: MAX_HISTORY_BYTES,
          },
          (event) =>
            Effect.sync(() => {
              if (event.type === "snapshot") history = event.snapshot.history;
            }),
        )
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: error.message,
              }),
          ),
        );
      stop();
      return {
        terminals,
        terminalId: target.terminalId,
        text: terminalText(history, lines ?? 200),
      };
    }),
  ),
});
