/**
 * The floating voice panel. It records the microphone at 16 kHz and hands every block to the main
 * process, which cuts and transcribes it; everything else is drawn from main's messages.
 */
export const VOICE_PANEL_HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  :root { color-scheme: dark; --ease: cubic-bezier(.22,.8,.3,1); }
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
  body { font: 12.5px/18px -apple-system, "SF Pro Text", system-ui, sans-serif; color: #f3f1ea; -webkit-user-select: none; cursor: default; }
  /* The window keeps its size; only the card moves, so nothing jumps. */
  #card { position: absolute; left: 0; right: 0; bottom: 0; box-sizing: border-box; overflow: hidden; border-radius: 11px; border: 1px solid rgba(255,255,255,.16); background: #1c1c1f; opacity: 0; transform: translateY(10px); pointer-events: none; transition: height .3s var(--ease), opacity .2s ease-out, transform .3s var(--ease); }
  #card.open { opacity: 1; transform: none; pointer-events: auto; }
  #inner { padding: 9px 12px 10px; }
  #head { display: flex; align-items: center; gap: 7px; min-height: 16px; font: 600 10px/16px ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .03em; text-transform: uppercase; color: rgba(243,241,234,.62); }
  #dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: #e5484d; transition: transform .25s ease-out; }
  body:not([data-view="listening"]) #dot { display: none; }
  #title { flex: 1; white-space: nowrap; }
  #text { margin-top: 5px; white-space: pre-wrap; word-break: break-word; max-height: 162px; overflow-y: auto; scrollbar-width: none; transition: opacity .25s ease-out; }
  #text:empty { display: none; }
  body[data-view="listening"] #text, body[data-view="working"] #text { max-height: 54px; }
  body[data-view="working"] #text { opacity: .55; }
  .new { animation: appear .4s ease-out; }
  @keyframes appear { from { opacity: 0; } }
  #actions { display: flex; gap: 6px; margin-top: 9px; justify-content: flex-end; }
  #actions:empty { display: none; }
  button { font: 500 11.5px/1 -apple-system, system-ui, sans-serif; color: #f3f1ea; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.18); border-radius: 6px; padding: 5px 9px; transition: background .15s ease-out; }
  button:hover { background: rgba(255,255,255,.16); }
  button.primary { background: #f3f1ea; color: #161618; border-color: #f3f1ea; }
  #head button { background: none; border: 0; padding: 2px 0 2px 5px; color: rgba(243,241,234,.62); letter-spacing: 0; text-transform: none; }
  #head button.primary, #head button:hover { color: #f3f1ea; }
  @media (prefers-reduced-motion: reduce) { *, .new { transition: none !important; animation: none !important; } }
</style></head>
<body data-view="idle"><div id="card"><div id="inner">
  <div id="head"><span id="dot"></span><span id="title"></span></div>
  <div id="text"></div>
  <div id="actions"></div>
</div></div>
<script>
(() => {
  const bridge = window.ghostVoice;
  const $ = (id) => document.getElementById(id);
  let capture = null;
  // Every stop starts a new turn, so a microphone granted after "cancel" is closed again.
  let turn = 0;
  let shownButtons = "";

  // The dot follows the voice, so it is plain to see that the microphone hears something.
  const showLevel = (samples) => {
    const loudness = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    $("dot").style.transform = "scale(" + (1 + Math.min(0.9, loudness * 9)) + ")";
  };
  /** Keeps the words already on screen; only what changed after them fades in. */
  const write = (text) => {
    const element = $("text");
    const before = element.textContent;
    if (text === before) return;
    let same = 0;
    while (same < before.length && before[same] === text[same]) same++;
    same = text.lastIndexOf(" ", same) + 1;
    const added = document.createElement("span");
    added.className = "new";
    added.textContent = text.slice(same);
    element.replaceChildren(text.slice(0, same), ...(added.textContent ? [added] : []));
  };
  const stopCapture = () => {
    turn++;
    if (!capture) return;
    capture.stream.getTracks().forEach((track) => track.stop());
    capture.node.disconnect();
    capture.context.close();
    capture = null;
  };
  const record = async () => {
    stopCapture();
    const mine = turn;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (mine !== turn) return stream.getTracks().forEach((track) => track.stop());
      const context = new AudioContext({ sampleRate: 16000 });
      const source = context.createMediaStreamSource(stream);
      // shortcut: ScriptProcessorNode is deprecated; move to an AudioWorklet if Chromium drops it.
      const node = context.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (event) => {
        const samples = new Float32Array(event.inputBuffer.getChannelData(0));
        bridge.send({ action: "audio", samples });
        showLevel(samples);
      };
      source.connect(node);
      node.connect(context.destination);
      capture = { stream, context, node };
    } catch (error) {
      if (mine === turn) bridge.send({ action: "mic-error", message: String(error && error.name || error) });
    }
  };
  const finish = () => {
    const mine = turn;
    // The last word is still in the block being filled (4096 samples, 256 ms).
    setTimeout(() => {
      if (mine !== turn) return;
      stopCapture();
      bridge.send({ action: "end" });
    }, 300);
  };

  bridge.onMessage((message) => {
    if (message.cmd === "record") return void record();
    if (message.cmd === "finish") return finish();
    if (message.cmd === "abort") return stopCapture();
    if (message.cmd === "hide") return void $("card").classList.remove("open");
    document.body.dataset.view = message.view;
    $("title").textContent = message.title || "";
    const listening = message.view === "listening";
    write(message.text || "");
    // Live text arrives all the time; new buttons under the pointer would lose a click.
    const wanted = JSON.stringify([listening, message.actions || []]);
    if (wanted !== shownButtons) {
      shownButtons = wanted;
      const buttons = (message.actions || []).map((action, index) => {
        const button = document.createElement("button");
        button.textContent = action.label;
        if (index === message.actions.length - 1) button.className = "primary";
        button.addEventListener("click", () => bridge.send({ action: action.id }));
        return button;
      });
      // While it listens the buttons sit in the title row and the card stays small.
      $("head").replaceChildren($("dot"), $("title"), ...(listening ? buttons : []));
      $("actions").replaceChildren(...(listening ? [] : buttons));
    }
    $("card").style.height = $("inner").offsetHeight + 2 + "px";
    $("card").classList.add("open");
    $("text").scrollTo({ top: listening || message.view === "working" ? $("text").scrollHeight : 0, behavior: "smooth" });
  });
  // Clicks beside the card belong to the app below it.
  $("card").addEventListener("mouseenter", () => bridge.send({ action: "pointer", over: true }));
  $("card").addEventListener("mouseleave", () => bridge.send({ action: "pointer", over: false }));
  bridge.send({ action: "ready" });
})();
</script></body></html>`;
