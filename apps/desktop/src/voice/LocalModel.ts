// oxlint-disable effecttsgo/global-timers, effecttsgo/global-fetch -- used from Electron callbacks outside the Effect runtime, like VoiceAgent.
/** The server's own speech recognition on this Mac, for the voice agent. */
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentSpeechModels,
  type EnvironmentSpeechStatus,
} from "@t3tools/contracts";
import { encodeSpeechPcmRequest } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";

const MODEL_ID = "handy-computer/whisper-large-v3-turbo-gguf";
const POLL_MS = 5000;

export const make = Effect.gen(function* () {
  const auth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());

  const request = async (path: string, body?: Uint8Array<ArrayBuffer> | object) => {
    // Waits until the server is ready.
    const token = await run(auth.getBearerToken);
    const config = await run(pool.primary.pipe(Effect.flatMap((backend) => backend.currentConfig)));
    const base = Option.getOrThrow(config).httpBaseUrl;
    const binary = body instanceof Uint8Array;
    const response = await fetch(new URL(path, base), {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined
          ? {}
          : { "content-type": binary ? "application/octet-stream" : "application/json" }),
      },
      ...(body === undefined ? {} : { body: binary ? body : JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json() as Promise<unknown>;
  };

  // The server hears one recording at a time and turns a second one away.
  let last: Promise<unknown> = Promise.resolve();

  return {
    /** Downloads the model once when no local model is set up; a model the user chose stays. */
    install: async () => {
      const status = (await request("/api/voice/status")) as EnvironmentSpeechStatus;
      if (!status.supported || status.state !== "missing-model") return;
      // The download outlasts the request, so its end is read from the list.
      request("/api/voice/models/download", { modelId: MODEL_ID }).catch(() => undefined);
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const { models } = (await request("/api/voice/models")) as EnvironmentSpeechModels;
        const state = models.find((model) => model.id === MODEL_ID)?.state;
        if (state === "installed") break;
        // Failed or cancelled: Apple Speech writes until the next start tries again.
        if (state !== "downloading" && state !== "verifying") return;
      }
      await request("/api/voice/models/select", { modelId: MODEL_ID });
    },

    /** Null when the model is missing, busy or failed. */
    transcribe: async (pcm: Float32Array<ArrayBuffer>): Promise<string | null> => {
      try {
        const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        const body = encodeSpeechPcmRequest(bytes, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
        const answer = last.then(() => request("/api/voice/transcribe", body));
        last = answer.catch(() => undefined);
        return ((await answer) as { text: string }).text;
      } catch {
        return null;
      }
    },
  };
});
