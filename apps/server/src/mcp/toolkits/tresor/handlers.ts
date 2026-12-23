import { OrchestratorMcpFailure, type PreviewAutomationStatus } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DesktopBrowserChannel from "../../../preview/DesktopBrowserChannel.ts";
import { requireThreadMcpCapability } from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { TresorToolkit } from "./tools.ts";

const nichtDa = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const layer = McpToolAccess.toLayer(TresorToolkit, {
  tresor_anmelden: McpToolAccess.actsAsCaller(({ seite, tabId }) =>
    Effect.gen(function* () {
      const scope = yield* requireThreadMcpCapability("preview");
      const channel = yield* DesktopBrowserChannel.DesktopBrowserChannel;
      const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
      if (!channel.available) {
        return yield* nichtDa("The vault works only inside the desktop app.");
      }
      const tab = yield* broker.invoke<PreviewAutomationStatus>({
        scope,
        operation: "status",
        input: {},
        ...(tabId === undefined ? {} : { tabId }),
      });
      const key = { threadId: scope.thread.threadId, tabId: tab.tabId ?? "" };
      if (tab.tabId === null || !(yield* channel.isAttached(key))) {
        return yield* nichtDa("Open the site with preview_open first, then call this again.");
      }
      const antwort = yield* channel.tresor(key, seite ?? null);
      return antwort ?? (yield* nichtDa("The vault did not answer in time. Tell the user."));
    }),
  ),
});
