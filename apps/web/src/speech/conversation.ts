import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";

/** The capture worklet reports one smoothed level, 0 to 1 and four times the RMS, this often. */
const LEVEL_MS = 50;
/** The level fades for about half a second after a word, so the pause heard is that much longer. */
const PAUSE_MS = 700;
const MIN_SPEECH_MS = 500;
const GIVE_UP_LEVELS = 120_000 / LEVEL_MS;
/** The room still echoes the last word when a reading ends. */
const SETTLE_LEVELS = 300 / LEVEL_MS;
const WORK_START_MS = 10_000;
/** A send hands over to its run, and one run to the next, without counting as finished. */
const WORK_END_MS = 300;

export type ConversationPhase = "off" | "listening" | "thinking" | "speaking";

export type ConversationReply = {
  readonly id: string;
  readonly text: string;
  readonly streaming: boolean;
};

/** What a conversation does to the microphone, the reader and the thread it runs in. */
export type ConversationHost = {
  readonly startMic: () => Promise<void>;
  readonly micState: () => VoiceInputState;
  readonly cancelMic: () => void;
  /** Held, the microphone only measures loudness; see `createBrowserPcmCapture`. */
  readonly holdMic: (held: boolean, keepRecent?: boolean) => void;
  /** An approval or a disconnect keeps the composer from recording. */
  readonly micBlocked: () => boolean;
  /** Finishes the recording and sends its transcript. */
  readonly submit: () => void;
  readonly draftEmpty: () => boolean;
  /** Reads `markdown` from offset `from`; false when it did not reach the end. */
  readonly read: (id: string, markdown: string, from: number) => Promise<boolean>;
  readonly playing: () => boolean;
  readonly pauseReading: () => void;
  readonly resumeReading: () => void;
  readonly stopReading: () => void;
  readonly replies: () => ReadonlyArray<ConversationReply>;
  readonly working: () => boolean;
};

/** Reports true once someone spoke and then paused. Adapts to a steady background noise. */
export function createPauseDetector(spoken = false) {
  let floor = -60;
  let speech = spoken ? MIN_SPEECH_MS : 0;
  let quiet = 0;
  return {
    heard: () => speech >= MIN_SPEECH_MS,
    level: (level: number) => {
      const db = 20 * Math.log10(Math.max(level, 1e-6) / 4);
      if (db > Math.max(floor + 12, -50)) {
        speech += LEVEL_MS;
        quiet = 0;
        floor += LEVEL_MS / 1000;
      } else {
        floor = Math.max(-90, 0.95 * floor + 0.05 * db);
        quiet += LEVEL_MS;
        // A click or a cough, not speech.
        if (speech < MIN_SPEECH_MS && quiet > 300) speech = 0;
      }
      return speech >= MIN_SPEECH_MS && quiet >= PAUSE_MS;
    },
  };
}

// shortcut: compares loudness only, so over loud speakers a quiet voice needs the key; use echo
// cancellation of system audio once Electron offers it without another permission.
/**
 * Tells a person from the reading, which the microphone hears too: system voices bypass echo
 * cancellation. Louder sound pauses the reading; what stays loud after the echo fades is a person.
 */
function createBargeInDetector(reading: { pause: () => void; resume: () => void }) {
  let bar = 0.05;
  let learned = 0;
  let loud = 0;
  let probe = -1;
  let trigger = 0;
  let after = 0;
  return {
    probing: () => probe >= 0,
    reset: () => {
      loud = 0;
      probe = -1;
    },
    level: (level: number) => {
      if (probe < 0) {
        // The first second of reading shows how loud its echo is here.
        if (learned < 1000 / LEVEL_MS) {
          learned += 1;
          bar = Math.max(bar, level * 2);
          return false;
        }
        loud = level > bar ? loud + 1 : 0;
        if (loud < 5) return false;
        loud = 0;
        probe = 0;
        trigger = level;
        after = 0;
        reading.pause();
        return false;
      }
      probe += 1;
      if (probe > 10) after = Math.max(after, level);
      if (probe < 14) return false;
      probe = -1;
      if (after > Math.max(0.02, trigger / 5)) return true;
      bar = Math.max(bar, trigger * 2);
      reading.resume();
      return false;
    },
  };
}

// No sentence ends after a digit or a single letter, as in "20. Dezember" or "z. B.".
const SENTENCE_END = /(?<!\d|(?<!\p{L})\p{L})[.!?…]+["“”»)*_]*\s+|[。！？]+/gu;

/** Where the part of a growing reply that can be read already ends: after a sentence or line. */
export function speakableEnd(text: string, from: number) {
  let end = from;
  let offset = 0;
  let fence: string | null = null;
  for (const line of text.split(/(?<=\n)/)) {
    const mark = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (mark?.startsWith(fence)) fence = null;
    } else if (mark) fence = mark;
    // A table is only a table once its second row arrived, so it is read as a whole.
    else if (!line.trimStart().startsWith("|")) {
      for (const match of line.matchAll(SENTENCE_END))
        end = Math.max(end, offset + match.index + match[0].length);
      if (line.endsWith("\n")) end = Math.max(end, offset + line.length);
    }
    offset += line.length;
  }
  return end;
}

/** Blanks bare addresses, keeping every offset, so a spoken reply has no links in it. */
export function withoutBareLinks(markdown: string) {
  // No-break spaces, since a line starting with four plain ones would become a code block.
  return markdown.replace(
    /(?<!\]\(<?)<?\b(?:https?:\/\/|www\.)[^\s)>\]]*[^\s)>\].,;:!?]>?/g,
    (url) => "\u00a0".repeat(url.length),
  );
}

/**
 * A spoken conversation with one thread: listens, sends once the person pauses, reads the reply
 * while it is written, and listens again. Ends whenever the microphone stops for another reason.
 */
export function createConversation(host: ConversationHost) {
  let phase: ConversationPhase = "off";
  let mic: "closed" | "opening" | "open" | "transcribing" = "closed";
  let micRun = 0;
  let pauses = createPauseDetector();
  let quietLevels = 0;
  let settle = 0;
  let reading = false;
  let readRun = 0;
  let workSeen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let earlier = new Set<string>();
  const readTo = new Map<string, number>();
  const bargeIn = createBargeInDetector({
    pause: host.pauseReading,
    resume: host.resumeReading,
  });
  const listeners = new Set<() => void>();
  const setPhase = (next: ConversationPhase) => {
    if (next === phase) return;
    phase = next;
    for (const listener of listeners) listener();
  };

  const after = (ms: number, run: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      run();
    }, ms);
  };
  const stopReading = () => {
    if (!reading) return;
    reading = false;
    readRun += 1;
    bargeIn.reset();
    host.stopReading();
  };
  const end = () => {
    if (phase === "off") return;
    setPhase("off");
    clearTimeout(timer);
    timer = undefined;
    micRun += 1;
    const open = mic !== "closed";
    mic = "closed";
    if (open) host.cancelMic();
    stopReading();
  };

  const micClosed = () => mic === "closed";
  const openMic = async () => {
    const run = ++micRun;
    mic = "opening";
    // A recording that just ended gives the microphone back after its last state change.
    await Promise.resolve();
    if (run !== micRun) return;
    await host.startMic();
    if (run !== micRun) {
      // It ended while the microphone was still opening.
      if (micClosed()) host.cancelMic();
      return;
    }
    if (host.micState().phase !== "recording") {
      mic = "closed";
      if (phase === "listening" || !host.micBlocked()) end();
      return;
    }
    mic = "open";
    if (phase !== "listening") host.holdMic(true);
  };
  const listen = (spoken = false) => {
    clearTimeout(timer);
    timer = undefined;
    setPhase("listening");
    pauses = createPauseDetector(spoken);
    quietLevels = 0;
    settle = 0;
    if (mic === "open") {
      if (spoken) host.holdMic(false, true);
      else settle = SETTLE_LEVELS;
    } else if (mic === "closed") void openMic();
  };

  const read = async (reply: ConversationReply, from: number, to: number) => {
    reading = true;
    const run = ++readRun;
    setPhase("speaking");
    // Recording would freeze a draft the person is typing into.
    if (mic === "closed" && host.draftEmpty() && !host.micBlocked()) void openMic();
    const finished = await host.read(reply.id, withoutBareLinks(reply.text.slice(0, to)), from);
    if (run !== readRun) return;
    reading = false;
    bargeIn.reset();
    if (finished) threadChanged();
    else end();
  };
  const threadChanged = () => {
    if ((phase !== "thinking" && phase !== "speaking") || mic === "transcribing") return;
    const working = host.working();
    if (working) {
      workSeen = true;
      clearTimeout(timer);
      timer = undefined;
    }
    if (reading) return;
    for (const reply of host.replies()) {
      if (earlier.has(reply.id)) continue;
      const from = readTo.get(reply.id) ?? 0;
      const to = reply.streaming ? speakableEnd(reply.text, from) : reply.text.length;
      if (to <= from) continue;
      workSeen = true;
      readTo.set(reply.id, to);
      void read(reply, from, to);
      return;
    }
    setPhase("thinking");
    if (!workSeen || working) return;
    after(WORK_END_MS, () => {
      if (host.working()) return;
      // What the person typed meanwhile is theirs to finish.
      if (mic === "open" || host.draftEmpty()) listen();
      else end();
    });
  };

  const micChanged = () => {
    if (mic === "closed" || mic === "opening") return;
    const state = host.micState();
    if (state.phase === "recording") return;
    const transcribing = state.phase === "transcribing" || state.phase === "post-processing";
    if (transcribing && phase === "listening") {
      mic = "transcribing";
      workSeen = false;
      setPhase("thinking");
      return;
    }
    if (mic === "transcribing") {
      if (transcribing) return;
      mic = "closed";
      if (state.phase === "error") {
        if (state.errorCode !== "no-speech") return end();
        host.cancelMic();
        return listen();
      }
      earlier = new Set(host.replies().map((reply) => reply.id));
      readTo.clear();
      // Nothing was sent, such as after Stop: the transcript waits in the draft.
      after(WORK_START_MS, end);
      threadChanged();
      return;
    }
    // An approval closes the microphone while the reply goes on; anything else is the person.
    if (!transcribing) mic = "closed";
    if (phase === "listening" || !host.micBlocked()) end();
  };

  const interrupt = (spoken = false) => {
    if (phase !== "speaking") return;
    stopReading();
    listen(spoken);
  };
  const level = (value: number) => {
    if (mic !== "open") return;
    if (phase !== "listening") {
      if (reading && (bargeIn.probing() || host.playing()) && bargeIn.level(value)) interrupt(true);
      return;
    }
    if (settle > 0) {
      settle -= 1;
      if (settle === 0) host.holdMic(false);
      return;
    }
    if (pauses.level(value)) host.submit();
    else if (!pauses.heard() && ++quietLevels >= GIVE_UP_LEVELS) end();
  };

  return {
    getPhase: () => phase,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => {
      if (phase !== "off") return;
      host.stopReading();
      listen();
    },
    interrupt: () => interrupt(),
    end,
    level,
    micChanged,
    threadChanged,
  };
}
