import * as NodeVM from "node:vm";

import { expect, it, vi } from "vite-plus/test";

import { VOICE_PANEL_HTML } from "./voicePanelHtml.ts";

it("closes a microphone that is granted only after the recording was cancelled", async () => {
  let handle = (_message: { cmd: string }): void => undefined;
  let grant = (_stream: unknown): void => undefined;
  let stopped = 0;
  let contexts = 0;
  const script = VOICE_PANEL_HTML.split("<script>")[1]!.split("</script>")[0]!;
  NodeVM.runInNewContext(script, {
    document: { getElementById: () => ({ addEventListener: () => undefined }) },
    window: {
      ghostVoice: {
        send: () => undefined,
        onMessage: (listener: typeof handle) => (handle = listener),
      },
    },
    navigator: {
      mediaDevices: { getUserMedia: () => new Promise((resolve) => (grant = resolve)) },
    },
    AudioContext: function () {
      contexts++;
    },
  });
  handle({ cmd: "record" });
  handle({ cmd: "abort" });
  grant({ getTracks: () => [{ stop: () => stopped++ }] });
  await vi.waitFor(() => expect(stopped).toBe(1));
  expect(contexts).toBe(0);
});
