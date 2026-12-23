import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type GhostModus, type ThreadId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { type KeyboardEvent, useState } from "react";

import { chefAuswahl, chefWechsel, LEADER_NAMES } from "../components/settings/ghostSettings.logic";
import { Button } from "../components/ui/button";
import { useSidebarMobile } from "../components/ui/sidebar";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { usePrimarySettings, useUpdatePrimarySettings } from "../hooks/useSettings";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { buildThreadRouteParams } from "../threadRoutes";
import { SendDots } from "./SendDots";
import { useAssistantChat } from "./useAssistantChat";

/**
 * The task field on the dashboard. Sending starts a chat led by the AI of the chosen mode, in the
 * project's own folder; what else the task needs (worktrees, more chats) is that AI's call.
 */
export function GhostComposer() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile } = useSidebarMobile();
  const environmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const entries = deriveProviderInstanceEntries(
    (environmentId ? providersByEnvironment.get(environmentId) : undefined) ?? [],
  );
  const modus = usePrimarySettings((settings) => settings.ghost.modus);
  const chosen = usePrimarySettings((settings) => settings.ghost.leaders);
  const leaders = chosen.includes(modus) ? chosen : [modus, ...chosen];
  const defaultModel = usePrimarySettings((settings) => settings.defaultModelSelection);
  const updateSettings = useUpdatePrimarySettings();
  const assistant = useAssistantChat(environmentId);

  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [handedOff, setHandedOff] = useState<
    ReadonlyArray<{ readonly threadId: ThreadId; readonly title: string }>
  >([]);

  const leader = chefAuswahl(modus, entries, defaultModel?.model);
  const leaderName = LEADER_NAMES[modus];
  const blocked =
    environmentId === null
      ? gt`This computer's server is not connected.`
      : leader === null
        ? gt`${{ name: leaderName }} is not set up yet.`
        : null;

  const switchModus = (next: GhostModus) => {
    if (next === modus) return;
    setFailure(null);
    updateSettings(chefWechsel(next, entries, defaultModel));
  };

  const send = async (stay: boolean) => {
    const text = prompt.trim();
    if (text === "" || sending || environmentId === null || !leader) return;
    setSending(true);
    setFailure(null);
    // The saved default keeps its options (effort and the like) when it is this leader's model.
    const modelSelection =
      defaultModel?.instanceId === leader.instanceId && defaultModel.model === leader.model
        ? defaultModel
        : leader;
    let chat;
    try {
      chat = await assistant.start({ text, modelSelection });
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : gt`The chat could not be started.`);
      return;
    } finally {
      setSending(false);
    }
    const { threadId, title } = chat;
    setPrompt("");
    if (stay) {
      setHandedOff((list) => [{ threadId, title }, ...list]);
      return;
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send(event.altKey);
  };

  const cannotSend = blocked !== null || sending || prompt.trim() === "";

  return (
    <div>
      <form
        className="ghost-pane ghost-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send(false);
        }}
      >
        <textarea
          // Opening the app lands here, so typing starts at once; a phone would pop its keyboard.
          autoFocus={!isMobile}
          rows={3}
          className="ghost-composer-text"
          aria-label={gt`Task for ${{ name: leaderName }}`}
          placeholder={gt`What should ${{ name: leaderName }} take on?`}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-3 pb-3">
          {leaders.length > 1 ? (
            <div className="ghost-lead-switch">
              <ToggleGroup
                aria-label={gt`Who leads`}
                value={[modus]}
                onValueChange={(next) => {
                  const value = leaders.find((candidate) => candidate === next[0]);
                  if (value) switchModus(value);
                }}
              >
                {leaders.map((leader) => (
                  <Toggle key={leader} value={leader}>
                    {LEADER_NAMES[leader]}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          <div className="ml-auto flex items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={cannotSend}
                    onClick={() => void send(true)}
                  >
                    <T>Hand off only</T>
                  </Button>
                }
              />
              <TooltipPopup side="top">
                <T>Starts the chat and stays here (Alt+Enter)</T>
              </TooltipPopup>
            </Tooltip>
            <Button type="submit" size="sm" disabled={cannotSend}>
              <SendDots />
              <T>Send</T>
            </Button>
          </div>
        </div>
      </form>
      {blocked === null ? null : (
        <p role="status" className="mt-2.5 px-1 text-sm text-muted-foreground">
          {blocked}
          {environmentId !== null && leader === null ? (
            <>
              {" "}
              <Link
                to="/settings/providers"
                search={{ environmentId }}
                className="text-foreground underline decoration-foreground/40 underline-offset-4 hover:decoration-foreground"
              >
                <T>Set it up</T>
              </Link>
            </>
          ) : null}
        </p>
      )}
      {failure === null ? null : (
        <p role="alert" className="mt-2.5 px-1 text-sm text-destructive-foreground">
          {failure}
        </p>
      )}
      {handedOff.length === 0 || environmentId === null ? null : (
        <ul aria-label={gt`Handed off`} className="mt-3 flex flex-col gap-1 px-1 text-sm">
          {handedOff.map((chat) => (
            <li key={chat.threadId} className="flex items-baseline gap-2">
              <span className="flex-none text-muted-foreground">
                <T>Handed off</T>
              </span>
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(environmentId, chat.threadId))}
                className="min-w-0 truncate underline decoration-foreground/25 underline-offset-4 hover:decoration-foreground"
              >
                {chat.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
