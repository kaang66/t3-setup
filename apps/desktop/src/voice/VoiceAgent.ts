// oxlint-disable effecttsgo/global-timers, effecttsgo/node-builtin-import -- Electron callbacks and the t3 CLI child run outside the Effect runtime, like the permission helper.
/**
 * The assistant's voice agent: a menu bar item and global shortcuts open a non-activating panel that
 * listens. A spoken task starts a thread through the bundled `t3 thread start --wait`, so the
 * server's default model (set by who leads) and its sign-in apply; when the run ends, a
 * notification offers the report. Dictation pastes the text into the app in front instead.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";
import { GHOST_ORCHESTRATOR_PROJECT } from "@t3tools/contracts";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as AppleSpeech from "../speech/AppleSpeech.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  cleanTranscript,
  defaultVoiceLanguage,
  isProjectMissing,
  parseThreadStartOutput,
  shortReport,
  VOICE_LANGUAGES,
  type VoiceLanguage,
} from "./voiceAgent.logic.ts";
import { VOICE_PANEL_HTML } from "./voicePanelHtml.ts";

const CHANNEL = "ghost:voice-panel";
const TASK_SHORTCUT = "Alt+Space";
const DICTATE_SHORTCUT = "Alt+Shift+Space";
const PANEL_WIDTH = 420;
// Partials re-transcribe the whole recording, so stop them once that gets slow.
const MAX_PARTIAL_SAMPLES = 16_000 * 45;
const PASTE_DELAY_MS = 120;
const CLIPBOARD_RESTORE_MS = 450;

/** Holds everything on the clipboard (text, pictures, files) and returns how to put it back. */
async function keepClipboard(): Promise<() => Promise<void>> {
  const kept: Array<Record<string, Blob | Electron.ClipboardBookmark>> = [];
  for (const item of await Electron.clipboard.read()) {
    const data: (typeof kept)[number] = {};
    for (const type of item.types) {
      // A format its app no longer delivers is skipped; the others still come back.
      const value = await item.getType(type).catch(() => null);
      if (value !== null) data[type] = value;
    }
    if (Object.keys(data).length > 0) kept.push(data);
  }
  return async () => {
    if (kept.length === 0) Electron.clipboard.clear();
    else await Electron.clipboard.write(kept.map((data) => new Electron.ClipboardItem(data)));
  };
}

type Mode = "task" | "dictate";
type Action = { readonly id: string; readonly label: string };
interface Report {
  readonly threadId: string | null;
  readonly title: string;
  readonly text: string;
}

const APP = DesktopEnvironment.APP_BASE_NAME;

const COPY = {
  "de-DE": {
    task: "Aufgabe",
    dictate: "Diktat",
    listening: "Hört zu",
    hint: "Kürzel nochmal = fertig",
    done: "Fertig",
    cancel: "Abbrechen",
    writing: "Schreibt mit",
    started: `${APP} arbeitet daran`,
    nothing: "Nichts verstanden",
    pasted: "Eingefügt",
    clipboard: "In der Zwischenablage",
    clipboardHint: `Mit Cmd+V einfügen. Für automatisches Einfügen ${APP} unter Bedienungshilfen erlauben.`,
    finished: `${APP} ist fertig`,
    waiting: `${APP} braucht eine Antwort`,
    failed: `${APP} ist hängen geblieben`,
    showReport: "Bericht zeigen",
    yes: "Ja",
    open: `In ${APP} öffnen`,
    close: "Schließen",
    micDenied:
      "Kein Zugriff aufs Mikrofon. Erlauben unter Systemeinstellungen > Datenschutz > Mikrofon.",
    speechMissing: "Apple-Spracherkennung fehlt in diesem Build.",
    startFailed: "Chat konnte nicht starten",
    menuTask: "Aufgabe sprechen",
    menuDictate: "Diktieren",
    menuLanguage: "Sprache",
    shortcutTaken: "Kürzel belegt",
  },
  "en-US": {
    task: "Task",
    dictate: "Dictation",
    listening: "Listening",
    hint: "Shortcut again = done",
    done: "Done",
    cancel: "Cancel",
    writing: "Transcribing",
    started: `${APP} is on it`,
    nothing: "Heard nothing",
    pasted: "Pasted",
    clipboard: "On the clipboard",
    clipboardHint: `Paste with Cmd+V. Allow ${APP} under Accessibility to paste automatically.`,
    finished: `${APP} is done`,
    waiting: `${APP} needs an answer`,
    failed: `${APP} got stuck`,
    showReport: "Show report",
    yes: "Yes",
    open: `Open in ${APP}`,
    close: "Close",
    micDenied: "No microphone access. Allow it under System Settings > Privacy > Microphone.",
    speechMissing: "Apple Speech is missing from this build.",
    startFailed: "Could not start the chat",
    menuTask: "Speak a task",
    menuDictate: "Dictate",
    menuLanguage: "Language",
    shortcutTaken: "shortcut taken",
  },
} as const;

function readSavedLanguage(settingsPath: string): VoiceLanguage {
  try {
    const saved: unknown = JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")).language;
    const known = VOICE_LANGUAGES.find((entry) => entry.locale === saved);
    if (known) return known.locale;
  } catch {}
  return defaultVoiceLanguage(Electron.app.getPreferredSystemLanguages());
}

/** Setup restarts the app when it is done, so reading the switch once is enough. */
function switchedOff(serverSettingsPath: string): boolean {
  try {
    const settings = JSON.parse(NodeFS.readFileSync(serverSettingsPath, "utf8"));
    return settings.ghost?.features?.voice === false;
  } catch {
    return false;
  }
}

export const start = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin" || switchedOff(environment.serverSettingsPath)) return;
  const speech = yield* AppleSpeech.AppleSpeech;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const revealMain = () => run(Effect.option(desktopWindow.revealOrCreateMain));

  const settingsPath = NodePath.join(environment.stateDir, "voice-agent.json");
  let language = readSavedLanguage(settingsPath);
  const t = () => COPY[language];

  let panel: Electron.BrowserWindow | undefined;
  let panelReady: Promise<void> | undefined;
  let mode: Mode | null = null;
  let partialBusy = false;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let lastReport: Report | undefined;
  /** A message that asks for an answer and arrived during a recording. */
  let heldBack: (() => void) | undefined;
  let shownReport: Report | undefined;
  const children = new Set<NodeChildProcess.ChildProcess>();

  const placePanel = (height: number) => {
    if (!panel || panel.isDestroyed()) return;
    const area = Electron.screen.getDisplayNearestPoint(
      Electron.screen.getCursorScreenPoint(),
    ).workArea;
    panel.setBounds({
      x: Math.round(area.x + (area.width - PANEL_WIDTH) / 2),
      y: Math.round(area.y + area.height - height - 28),
      width: PANEL_WIDTH,
      height,
    });
  };

  const ensurePanel = () => {
    if (panel && !panel.isDestroyed()) return panelReady!;
    const voiceSession = Electron.session.fromPartition("ghost-voice-panel");
    // Only this panel's own page lives in the partition; it asks for the microphone and nothing else.
    voiceSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
      callback(
        permission === "media" &&
          "mediaTypes" in details &&
          (details.mediaTypes ?? []).every((type) => type === "audio"),
      ),
    );
    voiceSession.setPermissionCheckHandler((_contents, permission) => permission === "media");
    panel = new Electron.BrowserWindow({
      // An NSPanel with the non-activating style: clicks land without taking focus from the front app.
      type: "panel",
      width: PANEL_WIDTH,
      height: 80,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      vibrancy: "hud",
      visualEffectState: "active",
      roundedCorners: true,
      hasShadow: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      acceptFirstMouse: true,
      webPreferences: {
        preload: NodePath.join(environment.dirname, "voice-panel-preload.cjs"),
        session: voiceSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    panel.setAlwaysOnTop(true, "floating");
    panel.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (event) => event.preventDefault());
    panel.on("closed", () => {
      panel = undefined;
      panelReady = undefined;
      mode = null;
    });
    panelReady = new Promise<void>((resolve) => {
      const onReady = (event: Electron.IpcMainEvent, message: { action?: unknown }) => {
        if (event.sender === panel?.webContents && message?.action === "ready") {
          Electron.ipcMain.removeListener(CHANNEL, onReady);
          resolve();
        }
      };
      Electron.ipcMain.on(CHANNEL, onReady);
    });
    void panel.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(VOICE_PANEL_HTML)}`);
    return panelReady;
  };

  const show = async (view: {
    readonly view: string;
    readonly title: string;
    readonly hint?: string;
    readonly text?: string;
    readonly actions?: ReadonlyArray<Action>;
    readonly hideAfterMs?: number;
  }) => {
    // The panel shows the recording; another message would hide it and stop the recording.
    if (view.view === "info" && mode !== null) {
      if (view.actions) heldBack = () => void show(view);
      return;
    }
    await ensurePanel();
    clearTimeout(hideTimer);
    panel?.webContents.send(CHANNEL, view);
    if (panel && !panel.isVisible()) {
      placePanel(panel.getBounds().height);
      panel.showInactive();
    }
    if (view.hideAfterMs !== undefined) hideTimer = setTimeout(hidePanel, view.hideAfterMs);
  };
  const hidePanel = () => {
    clearTimeout(hideTimer);
    panel?.webContents.send(CHANNEL, { cmd: "abort" });
    mode = null;
    if (panel && !panel.isDestroyed()) panel.hide();
    const next = heldBack;
    heldBack = undefined;
    next?.();
  };

  const transcribe = async (pcm: ArrayBuffer) => {
    const result = await run(speech.transcribe(language, new Uint8Array(pcm)));
    return result.ok ? cleanTranscript(result.value) : null;
  };

  const listeningView = (text = "") => ({
    view: "listening",
    title: `${t().listening} · ${mode === "dictate" ? t().dictate : t().task}`,
    hint: t().hint,
    text,
    actions: [
      { id: "cancel", label: t().cancel },
      { id: "stop", label: t().done },
    ],
  });

  const begin = async (next: Mode) => {
    if (mode !== null) return void finish();
    if ((await run(speech.supportedLocales)).length === 0) {
      return void show({ view: "info", title: t().speechMissing, hideAfterMs: 4000 });
    }
    if (Electron.systemPreferences.getMediaAccessStatus("microphone") !== "granted") {
      // The system asks once; after a denial only System Settings can change it.
      if (!(await Electron.systemPreferences.askForMediaAccess("microphone"))) {
        return void show({ view: "info", title: t().micDenied, hideAfterMs: 6000 });
      }
    }
    mode = next;
    void run(speech.prepare(language));
    await show(listeningView());
    panel?.webContents.send(CHANNEL, { cmd: "record" });
  };
  const finish = () => {
    if (mode === null) return;
    panel?.webContents.send(CHANNEL, { cmd: "finish" });
  };

  const paste = async (text: string) => {
    const restoreClipboard = await keepClipboard();
    await Electron.clipboard.writeText(text);
    const showInClipboard = () =>
      void show({
        view: "info",
        title: t().clipboard,
        hint: "",
        text: `${text}\n\n${t().clipboardHint}`,
        actions: [{ id: "close", label: t().close }],
        hideAfterMs: 8000,
      });
    if (!Electron.systemPreferences.isTrustedAccessibilityClient(false)) return showInClipboard();
    await new Promise((resolve) => setTimeout(resolve, PASTE_DELAY_MS));
    NodeChildProcess.execFile(
      "/usr/bin/osascript",
      ["-e", 'tell application "System Events" to key code 9 using command down'],
      (error) => {
        // Without the Automation permission nothing was pasted, so the text stays to paste by hand.
        if (error) return showInClipboard();
        setTimeout(() => void restoreClipboard(), CLIPBOARD_RESTORE_MS);
        void show({ view: "info", title: t().pasted, text, hideAfterMs: 1500 });
      },
    );
  };

  const notifyDone = (report: Report, status: "completed" | "waiting" | "failed") => {
    lastReport = report;
    buildMenu();
    const title =
      status === "completed" ? t().finished : status === "waiting" ? t().waiting : t().failed;
    const notification = new Electron.Notification({
      title,
      body: report.title,
      actions: [{ type: "button", text: t().yes }],
    });
    const showReport = () => void openReport(report);
    notification.on("click", showReport);
    notification.on("action", showReport);
    notification.show();
  };

  const openReport = (report: Report) => {
    shownReport = report;
    return show({
      view: "report",
      title: report.title,
      text: report.text,
      actions: [
        { id: "close", label: t().close },
        ...(report.threadId === null ? [] : [{ id: "open", label: t().open }]),
      ],
    });
  };

  const openThread = async (threadId: string) => {
    hidePanel();
    const window = await revealMain();
    if (Option.isNone(window) || window.value.isDestroyed()) return;
    // The route needs the local server's environment id; the desktop app routes in the hash.
    await window.value.webContents
      .executeJavaScript(
        `(() => {
          const base = window.desktopBridge?.getLocalEnvironmentBootstraps()[0]?.httpBaseUrl ?? location.origin;
          return fetch(new URL("/.well-known/t3/environment", base)).then((r) => r.json()).then((d) => {
            const path = "/" + encodeURIComponent(d.environmentId) + "/" + ${JSON.stringify(encodeURIComponent(threadId))};
            history.pushState(null, "", window.desktopBridge ? "#" + path : path);
            dispatchEvent(new PopStateEvent("popstate"));
          });
        })()`,
      )
      .catch(() => undefined);
  };

  const runCli = (args: ReadonlyArray<string>) => {
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        ...(environment.isPackaged ? ["--require", environment.compileCachePath] : []),
        environment.backendEntryPath,
        ...args,
      ],
      {
        cwd: environment.homeDirectory,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", T3CODE_HOME: environment.baseDir },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    children.add(child);
    child.on("error", () => undefined);
    // A child that exits before reading raises EPIPE here; its exit code tells the rest.
    child.stdin.on("error", () => undefined);
    // Decoded as a stream, so a chunk border never splits an umlaut.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    return child;
  };

  const showStartFailed = (stderr: string) =>
    show({
      view: "info",
      title: t().startFailed,
      text: stderr.trim().split("\n").slice(-3).join("\n"),
      actions: [{ id: "close", label: t().close }],
    });

  const startTask = (text: string, projectAdded = false) => {
    const title = text.length > 70 ? `${text.slice(0, 69)}…` : text;
    const child = runCli([
      "thread",
      "start",
      GHOST_ORCHESTRATOR_PROJECT,
      "-",
      "--generate-title",
      "--wait",
      "--json",
    ]);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data: string) => (stdout += data));
    child.stderr.on("data", (data: string) => (stderr = (stderr + data).slice(-2000)));
    child.stdin.end(text);
    child.on("close", (code) => {
      children.delete(child);
      const outcome = parseThreadStartOutput(stdout, code);
      if (outcome.threadId === null && !projectAdded && isProjectMissing(stderr)) {
        // Same server command as "Add project" in the sidebar; then the task starts once more.
        const add = runCli(["project", "add", GHOST_ORCHESTRATOR_PROJECT]);
        let addError = "";
        add.stderr.on("data", (data: string) => (addError = (addError + data).slice(-2000)));
        add.stdin.end();
        add.on("close", (addCode) => {
          children.delete(add);
          if (addCode === 0) startTask(text, true);
          else void showStartFailed(addError);
        });
        return;
      }
      if (outcome.threadId === null) {
        void showStartFailed(stderr);
        return;
      }
      notifyDone(
        { threadId: outcome.threadId, title, text: shortReport(outcome.report) },
        outcome.status,
      );
    });
    if (!projectAdded) void show({ view: "info", title: t().started, text, hideAfterMs: 2500 });
  };

  const onMessage = async (event: Electron.IpcMainEvent, message: Record<string, unknown>) => {
    if (!panel || event.sender !== panel.webContents) return;
    switch (message?.action) {
      case "size":
        if (typeof message.height === "number") placePanel(Math.min(360, message.height));
        return;
      case "stop":
        return finish();
      case "cancel":
      case "close":
        return hidePanel();
      case "open":
        if (shownReport?.threadId) await openThread(shownReport.threadId);
        return;
      case "report":
        if (lastReport) await openReport(lastReport);
        return;
      case "mic-error":
        mode = null;
        return void show({ view: "info", title: t().micDenied, hideAfterMs: 6000 });
      case "pcm": {
        if (!(message.pcm instanceof ArrayBuffer) || mode === null) return;
        if (message.final !== true) {
          if (partialBusy || message.pcm.byteLength / 4 > MAX_PARTIAL_SAMPLES) return;
          partialBusy = true;
          const partial = await transcribe(message.pcm).finally(() => (partialBusy = false));
          if (partial && mode !== null) panel?.webContents.send(CHANNEL, listeningView(partial));
          return;
        }
        const finished = mode;
        mode = null;
        await show({ view: "working", title: t().writing });
        const text = message.pcm.byteLength === 0 ? null : await transcribe(message.pcm);
        if (!text) return void show({ view: "info", title: t().nothing, hideAfterMs: 1800 });
        return finished === "dictate" ? paste(text) : startTask(text);
      }
    }
  };
  Electron.ipcMain.on(CHANNEL, (event, message) => void onMessage(event, message));

  const registered = {
    task: Electron.globalShortcut.register(TASK_SHORTCUT, () => void begin("task")),
    dictate: Electron.globalShortcut.register(DICTATE_SHORTCUT, () => void begin("dictate")),
  };

  const tray = new Electron.Tray(Electron.nativeImage.createEmpty());
  tray.setTitle(APP);
  const buildMenu = () =>
    tray.setContextMenu(
      Electron.Menu.buildFromTemplate([
        {
          label: `${t().menuTask}  ${registered.task ? "⌥Space" : `(${t().shortcutTaken})`}`,
          click: () => void begin("task"),
        },
        {
          label: `${t().menuDictate}  ${registered.dictate ? "⌥⇧Space" : `(${t().shortcutTaken})`}`,
          click: () => void begin("dictate"),
        },
        ...(lastReport
          ? [{ label: t().showReport, click: () => void openReport(lastReport!) }]
          : []),
        { type: "separator" },
        {
          label: t().menuLanguage,
          submenu: VOICE_LANGUAGES.map((entry) => ({
            label: entry.label,
            type: "radio" as const,
            checked: entry.locale === language,
            click: () => {
              language = entry.locale;
              NodeFS.writeFileSync(settingsPath, JSON.stringify({ language }));
              buildMenu();
            },
          })),
        },
      ]),
    );
  buildMenu();

  Electron.app.on("will-quit", () => {
    Electron.globalShortcut.unregister(TASK_SHORTCUT);
    Electron.globalShortcut.unregister(DICTATE_SHORTCUT);
    for (const child of children) child.kill();
    tray.destroy();
  });
});
