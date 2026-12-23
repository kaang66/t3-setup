// oxlint-disable effecttsgo/node-builtin-import -- Drives the script as a child process.
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

const server = NodeURL.fileURLToPath(new URL("./mac-control.mjs", import.meta.url));

function talk(...messages: ReadonlyArray<object>) {
  const run = NodeChildProcess.spawnSync(process.execPath, [server], {
    input: messages.map((message) => `${JSON.stringify(message)}\n`).join(""),
    encoding: "utf8",
    env: { ...process.env, GHOST_MAC_APP: "/nonexistent/AssistantControl.app" },
  });
  return run.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

it("offers one tool and stays silent on notifications", () => {
  const answers = talk(
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "other" } },
  );
  expect(answers.map((answer) => answer.id)).toEqual([1, 2, 3]);
  expect(answers[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual(["mac"]);
  expect(answers[2].error.message).toBe("Unknown tool");
});

it("reports a missing helper as a tool error", () => {
  const [answer] = talk({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "mac", arguments: { action: "apps" } },
  });
  expect(answer.result.isError).toBe(true);
  expect(answer.result.content[0].text).toContain("AssistantControl did not answer");
});
