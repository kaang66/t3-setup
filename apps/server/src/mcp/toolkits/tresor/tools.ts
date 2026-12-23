import {
  OrchestratorMcpFailure,
  PreviewAutomationError,
  PreviewTabId,
  TresorAntwort,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as DesktopBrowserChannel from "../../../preview/DesktopBrowserChannel.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";

const TresorAnmeldenTool = Tool.make("tresor_anmelden", {
  description:
    "Sign the user in to a site they released in the app's vault, in the open preview tab's browser profile. You never see or type the password. No `seite`: list sites. `angemeldet`: reload the tab and check. `kein-formular`: maybe already signed in. `sitzung-abgelaufen`: only the user can renew it, in Settings > Assistant. Anything else: tell the user and stop; never retry, accounts lock.",
  parameters: Schema.Struct({
    seite: Schema.optional(Schema.String.check(Schema.isMaxLength(253))).annotate({
      description: "Site name from the list, such as campus.example.org.",
    }),
    tabId: Schema.optional(PreviewTabId),
  }),
  success: TresorAntwort,
  failure: Schema.Union([PreviewAutomationError, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    PreviewAutomationBroker.PreviewAutomationBroker,
    DesktopBrowserChannel.DesktopBrowserChannel,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Sign in with the vault")
  .annotate(Tool.OpenWorld, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const TresorToolkit = Toolkit.make(TresorAnmeldenTool);
