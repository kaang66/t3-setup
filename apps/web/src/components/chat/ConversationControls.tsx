import { useGT } from "gt-react";
import { AudioLinesIcon, HandIcon, XIcon } from "lucide-react";
import type { PointerEvent, ReactNode } from "react";

import type { Conversation } from "../../speech/useConversation";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";

const keepFocus = (event: PointerEvent) => event.preventDefault();

/** Beside the mic: turns the spoken conversation on and off. */
export function ConversationButton(props: {
  readonly conversation: Conversation;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { phase, available, shortcutLabel, start, end } = props.conversation;
  const active = phase !== "off";
  if (!active && !available) return null;
  const label = active ? gt`End conversation` : gt`Start conversation`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant={active ? "secondary" : "ghost"}
          aria-label={label}
          aria-pressed={active}
          disabled={!active && props.disabled}
          onPointerDown={keepFocus}
          onClick={active ? end : start}
          className="shrink-0"
        />
      }
      label={shortcutLabel ? `${label} (${shortcutLabel})` : label}
    >
      <AudioLinesIcon />
    </SharedTooltipTrigger>
  );
}

/** Above the composer for as long as a conversation runs, so the microphone is never on unseen. */
export function ConversationBar({ conversation }: { readonly conversation: Conversation }) {
  const gt = useGT();
  const { phase, shortcutLabel, interrupt, end } = conversation;
  if (phase === "off") return null;
  const interruptLabel = gt`Interrupt and speak`;
  return (
    <ComposerBanner.Attachment className="transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none">
      <ComposerBanner.Root role="toolbar" aria-label={gt`Conversation`}>
        <ComposerBanner.Row>
          <ComposerBanner.Content className="gap-1.5">
            <AudioLinesIcon aria-hidden className="size-3.5 shrink-0" />
            <span role="status" className="min-w-0 truncate py-1 font-medium">
              {phase === "listening"
                ? gt({ context: "spoken conversation status" })`Listening`
                : phase === "thinking"
                  ? gt`Waiting for the reply`
                  : gt`Reading aloud`}
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="flex-nowrap">
            {phase === "speaking" ? (
              <BarButton
                label={interruptLabel}
                tooltip={shortcutLabel ? `${interruptLabel} (${shortcutLabel})` : interruptLabel}
                onClick={interrupt}
              >
                <HandIcon />
              </BarButton>
            ) : null}
            <BarButton label={gt`End conversation`} onClick={end}>
              <XIcon />
            </BarButton>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function BarButton(props: {
  readonly label: string;
  readonly tooltip?: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={props.label}
            onPointerDown={keepFocus}
            onClick={props.onClick}
          >
            {props.children}
          </Button>
        }
      />
      <TooltipPopup>{props.tooltip ?? props.label}</TooltipPopup>
    </Tooltip>
  );
}
