import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  createConversation,
  createPauseDetector,
  speakableEnd,
  withoutBareLinks,
  type ConversationReply,
} from "./conversation";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const IDLE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const VOICE = 0.4;
const SILENCE = 0.001;

/** A microphone, a reader and a thread that do only what the test tells them to. */
function setup(options: { startFails?: boolean; opened?: Promise<void> } = {}) {
  let mic = IDLE;
  let replies: ConversationReply[] = [];
  let working = false;
  let draft = "";
  let blocked = false;
  let status: "idle" | "playing" | "paused" = "idle";
  let finishReading: ((finished: boolean) => void) | null = null;
  const read: string[] = [];
  const held: string[] = [];
  const setMic = (next: VoiceInputState) => {
    mic = next;
    conversation.micChanged();
  };
  const stopReading = () => {
    status = "idle";
    finishReading?.(false);
    finishReading = null;
  };
  const conversation = createConversation({
    startMic: async () => {
      await options.opened;
      setMic(
        options.startFails
          ? { phase: "error", error: "No microphone found.", errorAction: "settings" }
          : { ...IDLE, phase: "recording" },
      );
    },
    micState: () => mic,
    cancelMic: () => setMic(IDLE),
    holdMic: (on, keepRecent) => {
      held.push(on ? "held" : keepRecent ? "released with recent" : "released");
    },
    micBlocked: () => blocked,
    submit: () => setMic({ ...IDLE, phase: "transcribing" }),
    draftEmpty: () => draft === "",
    read: (_id, markdown, from) => {
      read.push(markdown.slice(from));
      status = "playing";
      return new Promise((resolve) => {
        finishReading = resolve;
      });
    },
    playing: () => status === "playing",
    pauseReading: () => {
      status = "paused";
    },
    resumeReading: () => {
      status = "playing";
    },
    stopReading,
    replies: () => replies,
    working: () => working,
  });
  const levels = (level: number, count: number) => {
    for (let index = 0; index < count; index++) conversation.level(level);
  };
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const thread = (next: { replies?: ConversationReply[]; working?: boolean }) => {
    if (next.replies) replies = next.replies;
    if (next.working !== undefined) working = next.working;
    conversation.threadChanged();
  };
  return {
    conversation,
    read,
    held,
    levels,
    settle,
    thread,
    setMic,
    micPhase: () => mic.phase,
    reading: () => status,
    type: (text: string) => {
      draft = text;
    },
    block: () => {
      blocked = true;
    },
    readToEnd: async () => {
      status = "idle";
      finishReading?.(true);
      finishReading = null;
      await settle();
    },
    /** Starts, speaks a sentence, and lets its transcript go out. */
    ask: async () => {
      conversation.start();
      await settle();
      levels(VOICE, 20);
      levels(SILENCE, 20);
      expect(conversation.getPhase()).toBe("thinking");
      setMic(IDLE);
      thread({ working: true });
    },
  };
}

it("listens, sends after a pause, reads the reply while it is written, and listens again", async () => {
  const talk = setup();
  await talk.ask();
  expect(talk.micPhase()).toBe("idle");

  const reply = (text: string, streaming: boolean) => [{ id: "new", text, streaming }];
  talk.thread({ replies: reply("It is done. The tests", true) });
  expect(talk.conversation.getPhase()).toBe("speaking");
  expect(talk.read).toEqual(["It is done. "]);
  await talk.settle();
  // Open for interrupting, but nothing it hears is transcribed.
  expect(talk.micPhase()).toBe("recording");
  expect(talk.held).toEqual(["held"]);

  talk.thread({ replies: reply("It is done. The tests pass.", false), working: false });
  await talk.readToEnd();
  expect(talk.read).toEqual(["It is done. ", "The tests pass."]);
  await talk.readToEnd();
  expect(talk.conversation.getPhase()).toBe("thinking");
  await vi.advanceTimersByTimeAsync(300);
  expect(talk.conversation.getPhase()).toBe("listening");
  // The echo of the last word fades before it listens.
  expect(talk.held).toEqual(["held"]);
  talk.levels(VOICE, 6);
  expect(talk.held).toEqual(["held", "released"]);
});

it("does not read replies from before the question", async () => {
  const talk = setup();
  talk.thread({ replies: [{ id: "old", text: "Old reply.", streaming: false }] });
  await talk.ask();
  expect(talk.read).toEqual([]);
  expect(talk.conversation.getPhase()).toBe("thinking");
});

it("stops reading for a voice and keeps what it said, but not for its own echo", async () => {
  const talk = setup();
  await talk.ask();
  talk.thread({ replies: [{ id: "new", text: "A long reply.", streaming: false }] });
  await talk.settle();
  talk.levels(0.1, 20);

  // Louder than the echo was, but gone once the reading pauses.
  talk.levels(0.25, 5);
  expect(talk.reading()).toBe("paused");
  talk.levels(SILENCE, 14);
  expect(talk.reading()).toBe("playing");
  talk.levels(0.25, 20);
  expect(talk.reading()).toBe("playing");
  expect(talk.conversation.getPhase()).toBe("speaking");

  talk.levels(0.8, 5 + 14);
  expect(talk.reading()).toBe("idle");
  expect(talk.conversation.getPhase()).toBe("listening");
  expect(talk.held).toEqual(["held", "released with recent"]);
  talk.levels(SILENCE, 20);
  expect(talk.micPhase()).toBe("transcribing");
});

it("interrupts on request and listens", async () => {
  const talk = setup();
  await talk.ask();
  talk.thread({ replies: [{ id: "new", text: "A long reply.", streaming: false }] });
  await talk.settle();
  talk.conversation.interrupt();
  await talk.settle();
  expect(talk.reading()).toBe("idle");
  expect(talk.conversation.getPhase()).toBe("listening");
  expect(talk.micPhase()).toBe("recording");
});

it.each(["listening", "thinking", "speaking"] as const)(
  "ends while %s with the microphone and the reading off",
  async (phase) => {
    const talk = setup();
    if (phase === "listening") {
      talk.conversation.start();
      await talk.settle();
    } else await talk.ask();
    if (phase === "speaking") {
      talk.thread({ replies: [{ id: "new", text: "A long reply.", streaming: false }] });
      await talk.settle();
    }
    expect(talk.conversation.getPhase()).toBe(phase);
    talk.conversation.end();
    await vi.runAllTimersAsync();
    expect(talk.conversation.getPhase()).toBe("off");
    expect(talk.micPhase()).toBe("idle");
    expect(talk.reading()).toBe("idle");
  },
);

it("does not open the microphone when it ends before the microphone was ready", async () => {
  const talk = setup();
  talk.conversation.start();
  talk.conversation.end();
  await talk.settle();
  expect(talk.micPhase()).toBe("idle");
});

it("closes a microphone that only finished opening after the end", async () => {
  const opened = Promise.withResolvers<void>();
  const talk = setup({ opened: opened.promise });
  talk.conversation.start();
  await talk.settle();
  talk.conversation.end();
  opened.resolve();
  await talk.settle();
  expect(talk.micPhase()).toBe("idle");
});

it("ends when the microphone fails or the person discards the recording", async () => {
  const failing = setup({ startFails: true });
  failing.conversation.start();
  await failing.settle();
  expect(failing.conversation.getPhase()).toBe("off");
  // The composer still shows why.
  expect(failing.micPhase()).toBe("error");

  const discarded = setup();
  discarded.conversation.start();
  await discarded.settle();
  discarded.setMic(IDLE);
  expect(discarded.conversation.getPhase()).toBe("off");
});

it("listens again when nothing was understood", async () => {
  const talk = setup();
  talk.conversation.start();
  await talk.settle();
  talk.levels(VOICE, 20);
  talk.levels(SILENCE, 20);
  talk.setMic({ phase: "error", error: "", errorAction: "retry", errorCode: "no-speech" });
  await talk.settle();
  expect(talk.conversation.getPhase()).toBe("listening");
  expect(talk.micPhase()).toBe("recording");
});

it("reads on when an approval closes the microphone", async () => {
  const talk = setup();
  await talk.ask();
  talk.thread({ replies: [{ id: "new", text: "May I?", streaming: false }] });
  await talk.settle();
  talk.block();
  talk.setMic(IDLE);
  expect(talk.conversation.getPhase()).toBe("speaking");
  await talk.readToEnd();
  expect(talk.conversation.getPhase()).toBe("thinking");
});

it("ends when nothing is said, nothing was sent, or the person typed meanwhile", async () => {
  const silent = setup();
  silent.conversation.start();
  await silent.settle();
  silent.levels(SILENCE, 2_400);
  expect(silent.conversation.getPhase()).toBe("off");
  expect(silent.micPhase()).toBe("idle");

  const unsent = setup();
  unsent.conversation.start();
  await unsent.settle();
  unsent.setMic({ ...IDLE, phase: "transcribing" });
  unsent.setMic(IDLE);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(unsent.conversation.getPhase()).toBe("off");

  const typed = setup();
  await typed.ask();
  typed.type("half a thought");
  typed.thread({ working: false });
  await vi.advanceTimersByTimeAsync(300);
  expect(typed.conversation.getPhase()).toBe("off");
  expect(typed.micPhase()).toBe("idle");
});

it("takes a click for noise and a word for speech", () => {
  const click = createPauseDetector();
  for (const level of [0.1, 0.05, 0.02]) expect(click.level(level)).toBe(false);
  for (let index = 0; index < 100; index++) expect(click.level(SILENCE)).toBe(false);
});

it("reads whole sentences and never part of a code block", () => {
  const spoken = (text: string) => text.slice(0, speakableEnd(text, 0));
  expect(spoken("Am 20. Dezember, z. B. abends. Und")).toBe("Am 20. Dezember, z. B. abends. ");
  expect(spoken("Look:\n```js\nrun(). then\n")).toBe("Look:\n");
  // A finished block alone is nothing to say; it goes along with the text after it, which skips it.
  expect(spoken("Look:\n```js\nrun()\n```\nDone")).toBe("Look:\n");
  expect(spoken("Look:\n```js\nrun()\n```\nDone.\n")).toBe("Look:\n```js\nrun()\n```\nDone.\n");
  expect(spoken("| a | b |\n")).toBe("");
});

it("blanks bare addresses and keeps named links and every offset", () => {
  const markdown = "See https://example.com/a. Or [the docs](https://example.com/b).";
  const spoken = withoutBareLinks(markdown);
  expect(spoken).toHaveLength(markdown.length);
  expect(spoken.replace(/\u00a0+/, "~")).toBe("See ~. Or [the docs](https://example.com/b).");
});
