import type {
  ReadAloudSettings,
  ResolvedKeybindingsConfig,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { msg, useMessages } from "gt-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { toastReadAloudError } from "../components/chat/ReadAloudButton";
import { useClientSettings } from "../hooks/useSettings";
import type { MessageResolver } from "../i18n/messages";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import { getTerminalFocusOwner } from "../lib/terminalFocus";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useIsClientHostEnvironment } from "../state/clientHostEnvironment";
import { environmentThreadDetails } from "../state/threads";
import { createConversation, type ConversationPhase } from "./conversation";
import { readAloudController } from "./readAloud";
import {
  useVoiceTranscriptionDestination,
  type useEnvironmentSpeechInput,
} from "./useEnvironmentSpeechInput";
import { IDLE_VOICE_STATE, useRetainedVoiceInputSession } from "./voiceInputSession";

/** The read-aloud settings, with a voice that is made on this machine and skips code. */
function localReading(settings: ReadAloudSettings, localEnvironment: boolean): ReadAloudSettings {
  if (settings.provider === "local" && localEnvironment)
    return { ...settings, skipCodeBlocks: true };
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const language = settings.language === "auto" ? navigator.language : settings.language;
  const local = voices.filter((voice) => voice.localService);
  const voice =
    local.find(
      (candidate) => settings.provider === "system" && candidate.voiceURI === settings.voice,
    ) ??
    // Left to itself the browser may pick a voice from the network.
    (local.length === voices.length
      ? undefined
      : local.find((candidate) => candidate.lang.startsWith(language.slice(0, 2))));
  return { ...settings, provider: "system", voice: voice?.voiceURI ?? "", skipCodeBlocks: true };
}

type ConversationInput = {
  readonly threadRef: ScopedThreadRef;
  readonly speech: ReturnType<typeof useEnvironmentSpeechInput>;
  /** The composer cannot record, such as while an approval is open. */
  readonly micBlocked: boolean;
  readonly hidden: boolean;
  readonly working: boolean;
  readonly submit: () => void;
  readonly readDraftText: () => string;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly terminalOpen: boolean;
  readonly modelPickerOpen: boolean;
  /** When set, the chord is taken only while this has focus. */
  readonly targetRef?: React.RefObject<HTMLElement | null>;
};

export type Conversation = {
  readonly phase: ConversationPhase;
  readonly available: boolean;
  readonly shortcutLabel: string | null;
  readonly start: () => void;
  readonly interrupt: () => void;
  readonly end: () => void;
};

type ConversationContext = ConversationInput & {
  readonly session: ReturnType<typeof useRetainedVoiceInputSession>["session"];
  readonly m: MessageResolver;
  readonly readAloud: ReadAloudSettings;
  readonly localEnvironment: boolean;
  readonly available: boolean;
};

/** Wires one composer's conversation; `publish` hands it what the composer last rendered. */
function connectConversation(initial: ConversationContext) {
  let latest = initial;
  // Bound to the draft it was started for, so leaving that thread still closes the microphone.
  let recording: ReturnType<ConversationInput["speech"]["bindRecording"]> | null = null;
  const conversation = createConversation({
    startMic: () => {
      recording = latest.speech.bindRecording();
      return latest.speech.start();
    },
    micState: () => latest.session?.state ?? IDLE_VOICE_STATE,
    cancelMic: () => {
      latest.speech.cancel();
      recording?.cancel();
    },
    holdMic: (held, keepRecent) => latest.session?.setHeld(held, keepRecent),
    micBlocked: () => latest.micBlocked,
    submit: () => latest.submit(),
    draftEmpty: () => latest.readDraftText().trim() === "",
    read: async (messageId, markdown, from) => {
      const { readAloud, localEnvironment, threadRef } = latest;
      const id = `${scopedThreadKey(threadRef)}:${messageId}`;
      const settings = localReading(readAloud, localEnvironment);
      const finished = await readAloudController.start(id, markdown, settings, from, true);
      toastReadAloudError(id, latest.m(msg("Could not read aloud")));
      return finished;
    },
    playing: () => readAloudController.getSnapshot().status === "playing",
    pauseReading: () => readAloudController.pause(),
    resumeReading: () => void readAloudController.resume(),
    stopReading: () => readAloudController.stop(),
    replies: () =>
      appAtomRegistry
        .get(environmentThreadDetails.visibleTurnItemsAtom(latest.threadRef))
        .flatMap(({ item }) =>
          item.type === "assistant_message"
            ? [{ id: item.messageId, text: item.text, streaming: item.streaming }]
            : [],
        ),
    working: () => latest.working,
  });
  return {
    conversation,
    latest: () => latest,
    publish: (next: ConversationContext) => {
      latest = next;
    },
  };
}

/** Runs a spoken conversation with the thread the composer shows; its audio stays on this machine. */
export function useConversation(input: ConversationInput): Conversation {
  const destination = useVoiceTranscriptionDestination();
  const { session } = useRetainedVoiceInputSession(destination);
  const m = useMessages();
  const readAloud = useClientSettings((value) => value.readAloud);
  const localEnvironment = useIsClientHostEnvironment(readAloud.environmentId);
  const available =
    input.speech.available &&
    (destination.device === true ||
      (destination.clientHost === true && destination.cloudProvider === undefined) ||
      destination.localDefaultEnvironmentId !== undefined);
  const context = { ...input, session, m, readAloud, localEnvironment, available };
  const [{ conversation, latest, publish }] = useState(() => connectConversation(context));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed props to the running conversation
  useLayoutEffect(() => publish(context));
  const phase = useSyncExternalStore(conversation.subscribe, conversation.getPhase);
  const active = phase !== "off";

  const { threadRef, hidden, working } = input;
  const threadKey = scopedThreadKey(threadRef);
  const turnItemsAtom = environmentThreadDetails.visibleTurnItemsAtom(threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the conversation, and with it the microphone, when its thread leaves the screen or its microphone changes
  useEffect(
    () => () => {
      // The first press ever has no microphone yet; choosing one must not end what it started.
      if (session) conversation.end();
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Its cleanup is the point: another thread or a hidden composer ends the conversation.
    [conversation, threadKey, hidden, session],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the microphone while a conversation runs
  useEffect(() => {
    if (!active || !session) return;
    let heard = 0;
    const unsubscribes = [
      session.subscribe(conversation.micChanged),
      session.subscribeActivity(() => {
        const { levels, level } = session.getActivity();
        // Live text arrives here too, without a new level.
        if (levels > heard) conversation.level(level);
        heard = levels;
      }),
    ];
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [active, conversation, session]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the thread's streamed replies without rendering the composer for each
  useEffect(() => {
    if (!active) return;
    return appAtomRegistry.subscribe(turnItemsAtom, conversation.threadChanged);
  }, [active, conversation, turnItemsAtom]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the conversation that its run started or ended
  useEffect(
    () => conversation.threadChanged(),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The conversation reads `working` itself once told that it changed.
    [conversation, working],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the window keyboard listener for the conversation chord
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const current = latest();
      if (
        event.defaultPrevented ||
        event.isComposing ||
        current.hidden ||
        isCommandPaletteOpen() ||
        (current.targetRef && !current.targetRef.current?.contains(document.activeElement)) ||
        (event.target instanceof Element && event.target.closest("[data-keybinding-capture]"))
      )
        return;
      const command = resolveShortcutCommand(event, current.keybindings, {
        matchCommand: (candidate) => candidate === "composer.conversation",
        readContext: () => ({
          terminalFocus: getTerminalFocusOwner() !== null,
          terminalOpen: current.terminalOpen,
          modelPickerOpen: current.modelPickerOpen,
        }),
      });
      if (command !== "composer.conversation") return;
      const now = conversation.getPhase();
      if (now === "off" && (!current.available || current.micBlocked)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (now === "off") conversation.start();
      else if (now === "speaking") conversation.interrupt();
      else conversation.end();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [conversation, latest]);

  return {
    phase,
    available,
    shortcutLabel: shortcutLabelForCommand(input.keybindings, "composer.conversation", {
      context: { terminalFocus: false, terminalOpen: input.terminalOpen },
    }),
    start: conversation.start,
    interrupt: conversation.interrupt,
    end: conversation.end,
  };
}
