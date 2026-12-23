/**
 * The floating voice panel. It records the microphone at 16 kHz and hands raw Float32 PCM to the
 * main process, which transcribes it with Apple Speech; everything else is drawn from main's messages.
 */
export const VOICE_PANEL_HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  :root { color-scheme: dark; }
  html, body { margin: 0; background: transparent; overflow: hidden; }
  body { font: 13px/1.45 -apple-system, "SF Pro Text", system-ui, sans-serif; color: #f3f1ea; -webkit-user-select: none; cursor: default; }
  #card { margin: 0; padding: 11px 14px 12px; border-radius: 12px; border: 1px solid rgba(255,255,255,.16); background: rgba(22,22,26,.42); }
  #head { display: flex; align-items: baseline; gap: 8px; font: 600 10.5px/1 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; color: rgba(243,241,234,.62); }
  #dot { width: 7px; height: 7px; border-radius: 50%; background: #e5484d; align-self: center; display: none; }
  body[data-view="listening"] #dot { display: block; }
  #title { flex: 1; }
  #hint { font-weight: 400; letter-spacing: .02em; text-transform: none; }
  #text { margin-top: 7px; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow-y: auto; font-size: 13.5px; }
  #text:empty { display: none; }
  body[data-view="listening"] #text { color: rgba(243,241,234,.86); }
  #actions { display: flex; gap: 6px; margin-top: 10px; justify-content: flex-end; }
  #actions:empty { display: none; }
  button { font: 500 12px/1 -apple-system, system-ui, sans-serif; color: #f3f1ea; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.18); border-radius: 7px; padding: 6px 10px; }
  button.primary { background: #f3f1ea; color: #161618; border-color: #f3f1ea; }
  button:active { transform: translateY(1px); }
</style></head>
<body data-view="idle"><div id="card">
  <div id="head"><span id="dot"></span><span id="title"></span><span id="hint"></span></div>
  <div id="text"></div>
  <div id="actions"></div>
</div>
<script>
(() => {
  const bridge = window.ghostVoice;
  const $ = (id) => document.getElementById(id);
  let capture = null;
  let chunks = [];
  let partialTimer = 0;
  // Every stop starts a new turn, so a microphone granted after "cancel" is closed again.
  let turn = 0;

  const report = () => {
    const height = Math.ceil($("card").getBoundingClientRect().height);
    bridge.send({ action: "size", height });
  };
  const joined = () => {
    let length = 0;
    for (const chunk of chunks) length += chunk.length;
    const all = new Float32Array(length);
    let offset = 0;
    for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
    return all;
  };
  const stopCapture = () => {
    clearInterval(partialTimer);
    turn++;
    if (!capture) return;
    capture.stream.getTracks().forEach((track) => track.stop());
    capture.node.disconnect();
    capture.context.close();
    capture = null;
  };
  const record = async () => {
    stopCapture();
    chunks = [];
    const mine = turn;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (mine !== turn) return stream.getTracks().forEach((track) => track.stop());
      const context = new AudioContext({ sampleRate: 16000 });
      const source = context.createMediaStreamSource(stream);
      // shortcut: ScriptProcessorNode is deprecated; move to an AudioWorklet if Chromium drops it.
      const node = context.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (event) => chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      source.connect(node);
      node.connect(context.destination);
      capture = { stream, context, node };
      partialTimer = setInterval(() => {
        if (chunks.length > 0) bridge.send({ action: "pcm", pcm: joined().buffer, final: false });
      }, 1500);
    } catch (error) {
      if (mine === turn) bridge.send({ action: "mic-error", message: String(error && error.name || error) });
    }
  };
  const finish = () => {
    const pcm = joined();
    stopCapture();
    chunks = [];
    bridge.send({ action: "pcm", pcm: pcm.buffer, final: true });
  };

  bridge.onMessage((message) => {
    if (message.cmd === "record") return void record();
    if (message.cmd === "finish") return finish();
    if (message.cmd === "abort") { stopCapture(); chunks = []; return; }
    document.body.dataset.view = message.view;
    $("title").textContent = message.title || "";
    $("hint").textContent = message.hint || "";
    $("text").textContent = message.text || "";
    const actions = $("actions");
    actions.replaceChildren(...(message.actions || []).map((action, index) => {
      const button = document.createElement("button");
      button.textContent = action.label;
      if (index === message.actions.length - 1) button.className = "primary";
      button.addEventListener("click", () => bridge.send({ action: action.id }));
      return button;
    }));
    requestAnimationFrame(report);
  });
  bridge.send({ action: "ready" });
})();
</script></body></html>`;
