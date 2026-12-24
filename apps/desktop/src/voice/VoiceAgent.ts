// oxlint-disable effecttsgo/global-timers, effecttsgo/global-timers-in-effect, effecttsgo/global-date, effecttsgo/node-builtin-import -- Electron callbacks and the t3 CLI child run outside the Effect runtime, like the permission helper.
/**
 * The assistant's voice agent: a panel that never takes focus records tasks (`t3 thread start --wait`),
 * dictation (pasted into the app in front) and meetings. Recordings are cut at pauses and written
 * while they run, by the server's local model and by Apple Speech, which checks it (`pickText`).
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";
import {
  GHOST_DICTATIONS_FILE,
  type GhostDictation,
  GHOST_ORCHESTRATOR_PROJECT,
} from "@t3tools/contracts";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as AppleSpeech from "../speech/AppleSpeech.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as LocalModel from "./LocalModel.ts";
import {
  type AudioPiece,
  meetingLines,
  PieceCutter,
  pickText,
  SampleQueue,
} from "./recording.logic.ts";
import {
  cleanTranscript,
  defaultVoiceLanguage,
  isProjectMissing,
  parseThreadStartOutput,
  shortReport,
  VOICE_LANGUAGES,
  MAIN_LANGUAGES,
} from "./voiceAgent.logic.ts";
import { VOICE_PANEL_HTML } from "./voicePanelHtml.ts";

const CHANNEL = "ghost:voice-panel";
const TASK_SHORTCUT = "Alt+Space";
const DICTATE_SHORTCUT = "Alt+Shift+Space";
const MEETING_SHORTCUT = "Control+Alt+M";
// The panel's page needs a secure origin; on a data: URL Chromium offers no microphone.
const PANEL_URL = "https://ghost-voice.invalid/";
const PANEL_WIDTH = 260;
/** Room for the tallest card; the free part above a smaller one lets clicks through. */
const PANEL_HEIGHT = 250;
const PANEL_MARGIN = 14;
/** As long as the card takes to fade out. */
const PANEL_FADE_MS = 220;
const PARTIAL_MS = 800;
/** Holding fn longer than this is push-to-talk; a shorter press starts and the next one ends. */
const FN_HOLD_MS = 500;
const FN_ACCESS_POLL_MS = 5000;
const MEETING_VIEW_MS = 4000;
/** Stands where neither recognizer could write anything, so a gap never goes unnoticed. */
const GAP = "[…]";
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

type Mode = "task" | "dictate" | "meeting";
/** One running recording. */
interface Take {
  readonly mode: Mode;
  readonly cutter: PieceCutter;
  /** One entry per piece; a live partial until the piece's final text is there. */
  readonly texts: string[];
  /** Settles once every piece handed out so far is written. */
  written: Promise<void>;
  partial: string;
  readonly meeting?: Meeting;
}
interface Meeting {
  readonly startedAt: Date;
  readonly path: string;
  readonly system: SampleQueue;
  stopSystem: () => void;
  /** Lines the file did not take yet; each piece tries again. */
  unsaved: string;
}
const twoDigits = (value: number) => String(value).padStart(2, "0");
const clock = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
const day = (date: Date) =>
  `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;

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
    listening: "Hört zu",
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
    meeting: "Meeting läuft",
    meetingHint: "Mikrofon und Mac-Ton",
    meetingStop: "Beenden",
    hide: "Ausblenden",
    meetingSaved: "Meeting gespeichert",
    meetingFailed: "Meeting ließ sich nicht speichern",
    meetingRest: "Was in der Datei fehlt, liegt in der Zwischenablage.",
    noSystemSound: `Vom Mac kam kein Ton. Falls andere gesprochen haben: Systemeinstellungen > Datenschutz > Bildschirm- & Systemaudioaufnahme, dort ${APP} erlauben.`,
    summarize: "Zusammenfassen",
    me: "Ich",
    others: "Andere",
    summaryTask: (path: string) =>
      `Fasse dieses Meeting zusammen: ${path}\nLies die Datei ganz. Schreibe direkt unter die Überschrift einen Abschnitt "## Zusammenfassung" mit den wichtigsten Punkten, Entscheidungen und Aufgaben (wer, was, bis wann). Erfinde nichts und kennzeichne Unklares. Ändere den Wortlaut darunter nicht.`,
    menuMeeting: "Meeting aufnehmen",
    menuMeetingStop: "Meeting beenden",
    menuCopyLast: "Letztes Diktat kopieren",
    menuFnAccess: "fn-Taste: Bedienungshilfen erlauben",
    startFailed: "Chat konnte nicht starten",
    menuTask: "Aufgabe sprechen",
    menuDictate: "Diktieren",
    menuLanguage: "Sprache",
    shortcutTaken: "Kürzel belegt",
  },
  "en-US": {
    task: "Task",
    listening: "Listening",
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
    meeting: "Recording the meeting",
    meetingHint: "Microphone and Mac sound",
    meetingStop: "Stop",
    hide: "Hide",
    meetingSaved: "Meeting saved",
    meetingFailed: "Could not save the meeting",
    meetingRest: "What the file is missing is on the clipboard.",
    noSystemSound: `The Mac delivered no sound. If others spoke: allow ${APP} under System Settings > Privacy > Screen & System Audio Recording.`,
    summarize: "Summarize",
    me: "Me",
    others: "Others",
    summaryTask: (path: string) =>
      `Summarize this meeting: ${path}\nRead the whole file. Directly under the heading, add a section "## Summary" with the main points, decisions and tasks (who, what, by when). Invent nothing and mark what is unclear. Leave the transcript below unchanged.`,
    menuMeeting: "Record a meeting",
    menuMeetingStop: "Stop the meeting",
    menuCopyLast: "Copy the last dictation",
    menuFnAccess: "fn key: allow Accessibility",
    startFailed: "Could not start the chat",
    menuTask: "Speak a task",
    menuDictate: "Dictate",
    menuLanguage: "Language",
    shortcutTaken: "shortcut taken",
  },
} as const;

function readSavedLanguage(settingsPath: string): string {
  try {
    const saved: unknown = JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")).language;
    const known = VOICE_LANGUAGES.find((entry) => entry.locale === saved);
    if (known) return known.locale;
  } catch {}
  return defaultVoiceLanguage(Electron.app.getPreferredSystemLanguages());
}

/** Setup restarts the app when it is done, so reading its answers once is enough. */
function readSetup(serverSettingsPath: string, home: string) {
  let ghost: { features?: { voice?: unknown }; vaultPath?: unknown } | undefined;
  try {
    ghost = JSON.parse(NodeFS.readFileSync(serverSettingsPath, "utf8")).ghost;
  } catch {}
  const inHome = (path: string) => path.replace(/^~(?=\/|$)/, () => home);
  const chosen = typeof ghost?.vaultPath === "string" ? inHome(ghost.vaultPath) : "";
  return {
    voice: ghost?.features?.voice !== false,
    // The folder the Vault page shows, like `ghostPaths` in the server.
    vault: NodePath.isAbsolute(chosen) ? chosen : inHome(GHOST_ORCHESTRATOR_PROJECT),
  };
}

export const start = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin") return;
  const setup = readSetup(environment.serverSettingsPath, environment.homeDirectory);
  if (!setup.voice) return;
  const meetings = NodePath.join(setup.vault, "Meetings");
  const speech = yield* AppleSpeech.AppleSpeech;
  const localModel = yield* LocalModel.make;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const revealMain = () => run(Effect.option(desktopWindow.revealOrCreateMain));

  const settingsPath = NodePath.join(environment.stateDir, "voice-agent.json");
  let language = readSavedLanguage(settingsPath);
  const t = () => COPY[language === "de-DE" ? "de-DE" : "en-US"];
  const locales = () => [...new Set([language, ...MAIN_LANGUAGES])];

  let panel: Electron.BrowserWindow | undefined;
  let panelReady: Promise<void> | undefined;
  let take: Take | null = null;
  let partialBusy = false;
  let lastDictation = "";
  let finishedMeeting = "";
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastReport: Report | undefined;
  /** A message that asks for an answer and arrived during a recording. */
  let heldBack: (() => void) | undefined;
  let shownReport: Report | undefined;
  const children = new Set<NodeChildProcess.ChildProcess>();

  const placePanel = () => {
    if (!panel || panel.isDestroyed()) return;
    const area = Electron.screen.getDisplayNearestPoint(
      Electron.screen.getCursorScreenPoint(),
    ).workArea;
    panel.setBounds({
      x: Math.round(area.x + area.width - PANEL_WIDTH - PANEL_MARGIN),
      y: Math.round(area.y + area.height - PANEL_HEIGHT - PANEL_MARGIN),
      width: PANEL_WIDTH,
      height: PANEL_HEIGHT,
    });
  };

  const ensurePanel = () => {
    if (panel && !panel.isDestroyed()) return panelReady!;
    const voiceSession = Electron.session.fromPartition("ghost-voice-panel");
    // Every https request of this partition gets the panel, so it can reach nothing else.
    if (!voiceSession.protocol.isProtocolHandled("https"))
      voiceSession.protocol.handle(
        "https",
        () =>
          new Response(VOICE_PANEL_HTML, {
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      );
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
      height: PANEL_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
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
    panel.setIgnoreMouseEvents(true, { forward: true });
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
      dropTake();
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
    void panel.loadURL(PANEL_URL);
    return panelReady;
  };

  const show = async (view: {
    readonly view: string;
    readonly title: string;
    readonly text?: string;
    readonly actions?: ReadonlyArray<Action>;
    readonly hideAfterMs?: number;
  }) => {
    // The panel shows the recording; another message would hide it and stop the recording.
    if (view.view !== "listening" && take !== null && take.mode !== "meeting") {
      if (view.actions) heldBack = () => void show(view);
      return;
    }
    await ensurePanel();
    clearTimeout(hideTimer);
    clearTimeout(fadeTimer);
    if (panel && !panel.isVisible()) {
      placePanel();
      panel.showInactive();
    }
    panel?.webContents.send(CHANNEL, view);
    if (view.hideAfterMs !== undefined) hideTimer = setTimeout(hidePanel, view.hideAfterMs);
  };
  const dropTake = () => {
    take?.meeting?.stopSystem();
    take = null;
  };
  /** Hides the panel. A meeting goes on behind it; any other recording is thrown away. */
  const hidePanel = () => {
    clearTimeout(hideTimer);
    if (take?.mode !== "meeting") {
      if (panel && !panel.isDestroyed()) panel.webContents.send(CHANNEL, { cmd: "abort" });
      take = null;
    }
    if (panel && !panel.isDestroyed()) {
      panel.webContents.send(CHANNEL, { cmd: "hide" });
      panel.setIgnoreMouseEvents(true, { forward: true });
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => {
        if (panel && !panel.isDestroyed()) panel.hide();
      }, PANEL_FADE_MS);
    }
    const next = heldBack;
    heldBack = undefined;
    next?.();
  };

  const appleText = async (locale: string, pcm: Float32Array<ArrayBuffer>) => {
    const result = await run(
      speech.transcribe(locale, new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)),
    );
    return result.ok ? cleanTranscript(result.value) : null;
  };

  /** The text of one piece, or null when no recognizer could run. */
  const hear = async (pcm: Float32Array<ArrayBuffer>) => {
    if (!pcm.some((sample) => Math.abs(sample) > 0.002)) return "";
    // The model finds the language itself, so Apple listens in all and the closest one checks it.
    const [model, ...apple] = await Promise.all([
      localModel.transcribe(pcm),
      ...locales().map((locale) => appleText(locale, pcm)),
    ]);
    return pickText({ model: model === null ? null : cleanTranscript(model), apple });
  };

  const writePiece = (current: Take, piece: AudioPiece) => {
    const at = clock(new Date());
    const index = current.texts.push(current.partial) - 1;
    current.partial = "";
    current.written = current.written.then(async () => {
      if (current.meeting === undefined) {
        current.texts[index] = (await hear(piece[0]!)) ?? GAP;
        return;
      }
      const me = (await hear(piece[0]!)) ?? GAP;
      const others = (await hear(piece[1]!)) ?? GAP;
      const lines = meetingLines(
        at,
        { label: t().me, text: me },
        { label: t().others, text: others },
      );
      current.texts[index] = lines;
      current.meeting.unsaved += lines;
      try {
        NodeFS.appendFileSync(current.meeting.path, current.meeting.unsaved);
        current.meeting.unsaved = "";
      } catch {}
    });
  };

  const textOf = (current: Take) => cleanTranscript([...current.texts, current.partial].join(" "));

  const listeningView = (current: Take) =>
    current.mode === "meeting"
      ? {
          view: "listening",
          title: t().meeting,
          text: t().meetingHint,
          actions: [
            { id: "close", label: t().hide },
            { id: "stop", label: t().meetingStop },
          ],
          hideAfterMs: MEETING_VIEW_MS,
        }
      : {
          view: "listening",
          title: current.mode === "dictate" ? t().listening : t().task,
          text: textOf(current),
          actions: [
            { id: "cancel", label: t().cancel },
            { id: "stop", label: t().done },
          ],
        };

  /** Shows what was said since the last cut, before the piece is complete. */
  const showPartial = async () => {
    const current = take;
    if (!current || current.mode === "meeting" || partialBusy) return;
    const pending = current.cutter.pending()[0];
    if (!pending) return;
    partialBusy = true;
    const pieces = current.texts.length;
    const partial = await hear(pending).finally(() => (partialBusy = false));
    if (take !== current) return;
    // A piece cut meanwhile already holds these words.
    if (partial && current.texts.length === pieces) current.partial = partial;
    panel?.webContents.send(CHANNEL, listeningView(current));
  };
  setInterval(() => void showPartial(), PARTIAL_MS);

  /** Records what the Mac plays; a changed output device needs a new recording. */
  const recordSystem = (meeting: Meeting) => {
    if (speech.helperPath === undefined) return;
    let stopped = false;
    const child = NodeChildProcess.spawn(speech.helperPath, ["system-audio"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    child.on("error", () => undefined);
    child.stdout.on("data", (bytes: Buffer) => meeting.system.push(bytes));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (events: string) => {
      if (events.includes("device_invalidated")) child.kill();
    });
    const startedAt = Date.now();
    child.on("close", () => {
      children.delete(child);
      // One that dies at once would die again: the meeting goes on with the microphone.
      if (!stopped && Date.now() - startedAt > 2000) recordSystem(meeting);
    });
    meeting.stopSystem = () => {
      stopped = true;
      child.kill();
    };
  };

  const newMeeting = (): Meeting => {
    const startedAt = new Date();
    NodeFS.mkdirSync(meetings, { recursive: true });
    const time = clock(startedAt);
    const path = NodePath.join(meetings, `${day(startedAt)} ${time.replace(":", ".")} Meeting.md`);
    // "wx" keeps a meeting that already has this name.
    NodeFS.writeFileSync(
      path,
      `---\ntype: meeting\ndate: ${day(startedAt)}\ntags: [meeting]\n---\n# Meeting ${day(startedAt)} ${time}\n\n`,
      { flag: "wx" },
    );
    return { startedAt, path, system: new SampleQueue(), stopSystem: () => undefined, unsaved: "" };
  };

  const begin = async (mode: Mode) => {
    if (take !== null) {
      // A meeting ends only through its own shortcut, menu item or button.
      if (take.mode === "meeting" && mode !== "meeting") return Electron.shell.beep();
      return finish();
    }
    // Set before the first wait, so a second press during it ends this recording.
    const current: Take = {
      mode,
      cutter: new PieceCutter(),
      texts: [],
      written: Promise.resolve(),
      partial: "",
    };
    take = current;
    const fail = (title: string, hideAfterMs: number) => {
      if (take === current) dropTake();
      return void show({ view: "info", title, hideAfterMs });
    };
    if (Electron.systemPreferences.getMediaAccessStatus("microphone") !== "granted") {
      // The system asks once; after a denial only System Settings can change it.
      if (!(await Electron.systemPreferences.askForMediaAccess("microphone")))
        return fail(t().micDenied, 6000);
    }
    if (take !== current) return;
    for (const locale of locales()) void run(speech.prepare(locale));
    if (mode === "meeting") {
      try {
        const meeting = newMeeting();
        take = { ...current, meeting };
        recordSystem(meeting);
      } catch {
        take = current;
        return fail(t().meetingFailed, 6000);
      }
      buildMenu();
    }
    const started = take;
    await show(listeningView(started));
    if (take === started) panel?.webContents.send(CHANNEL, { cmd: "record" });
  };
  const finish = () => {
    if (take === null) return;
    panel?.webContents.send(CHANNEL, { cmd: "finish" });
  };

  /** Kept before it is pasted, so a text that lands nowhere is found again on the Dictations page. */
  const remember = (text: string) => {
    try {
      NodeFS.appendFileSync(
        NodePath.join(environment.stateDir, GHOST_DICTATIONS_FILE),
        `${JSON.stringify({ at: new Date().toISOString(), text } satisfies GhostDictation)}\n`,
        { mode: 0o600 },
      );
    } catch {
      // The text is still pasted.
    }
  };

  /** The microphone is closed: writes the rest and hands the text on. */
  const complete = async () => {
    const current = take;
    if (current === null) return;
    dropTake();
    buildMenu();
    await show({
      view: "working",
      title: t().writing,
      ...(current.meeting ? {} : { text: textOf(current) }),
    });
    const rest = current.cutter.pending();
    if (rest.length > 0) writePiece(current, rest);
    await current.written;
    if (current.meeting) return finishMeeting(current, current.meeting);
    const text = textOf(current);
    if (text === "") return show({ view: "info", title: t().nothing, hideAfterMs: 1800 });
    remember(text);
    if (current.mode === "task") return startTask(text);
    lastDictation = text;
    buildMenu();
    return paste(text);
  };

  const finishMeeting = async (current: Take, meeting: Meeting) => {
    if (current.texts.every((text) => text === "")) {
      // Only the heading written at the start is in it.
      NodeFS.rmSync(meeting.path, { force: true });
      return show({ view: "info", title: t().nothing, text: t().noSystemSound, hideAfterMs: 8000 });
    }
    if (meeting.unsaved !== "") {
      await Electron.clipboard.writeText(meeting.unsaved);
      return show({
        view: "info",
        title: t().meetingFailed,
        text: t().meetingRest,
        actions: [{ id: "close", label: t().close }],
      });
    }
    finishedMeeting = meeting.path;
    return show({
      view: "info",
      title: t().meetingSaved,
      text: [
        NodePath.basename(meeting.path),
        ...(meeting.system.heard ? [] : [t().noSystemSound]),
      ].join("\n\n"),
      actions: [
        { id: "close", label: t().close },
        { id: "summarize", label: t().summarize },
      ],
    });
  };

  const paste = async (text: string) => {
    const restoreClipboard = await keepClipboard();
    await Electron.clipboard.writeText(text);
    const showInClipboard = () =>
      void show({
        view: "info",
        title: t().clipboard,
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
      case "pointer":
        return panel.setIgnoreMouseEvents(message.over !== true, { forward: true });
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
      case "summarize":
        return startTask(t().summaryTask(finishedMeeting));
      case "mic-error":
        dropTake();
        buildMenu();
        return void show({ view: "info", title: t().micDenied, hideAfterMs: 6000 });
      case "audio": {
        if (!(message.samples instanceof Float32Array) || take === null) return;
        const microphone = new Float32Array(message.samples);
        const piece = take.cutter.push(
          take.meeting ? [microphone, take.meeting.system.read(microphone.length)] : [microphone],
        );
        if (piece) writePiece(take, piece);
        return;
      }
      case "end":
        return complete();
    }
  };
  Electron.ipcMain.on(CHANNEL, (event, message) => void onMessage(event, message));

  const registered = {
    task: Electron.globalShortcut.register(TASK_SHORTCUT, () => void begin("task")),
    dictate: Electron.globalShortcut.register(DICTATE_SHORTCUT, () => void begin("dictate")),
    meeting: Electron.globalShortcut.register(MEETING_SHORTCUT, () => void begin("meeting")),
  };

  let fnPressedAt = 0;
  const onFnKey = (event: string) => {
    if (event === "down") {
      // During a meeting fn may be the start of fn-M, which ends it.
      if (take?.mode === "meeting") return;
      // Only the press that starts a recording can be held to talk.
      fnPressedAt = take === null ? Date.now() : 0;
      return void begin("dictate");
    }
    if (event === "meeting") {
      // The fn before the M already started a dictation.
      if (fnPressedAt !== 0) hidePanel();
      fnPressedAt = 0;
      return void begin("meeting");
    }
    const heldFor = fnPressedAt === 0 ? 0 : Date.now() - fnPressedAt;
    if (event === "other" && fnPressedAt !== 0) hidePanel();
    if (event === "up" && heldFor > FN_HOLD_MS) finish();
    fnPressedAt = 0;
  };
  const fnAllowed = () => Electron.systemPreferences.isTrustedAccessibilityClient(false);
  const listenForFn = () => {
    if (speech.helperPath === undefined) return;
    if (!fnAllowed()) return void setTimeout(listenForFn, FN_ACCESS_POLL_MS);
    buildMenu();
    const child = NodeChildProcess.spawn(
      speech.helperPath,
      ["fn-key", NodePath.join(environment.stateDir, "fn-key-action")],
      { stdio: ["pipe", "pipe", "ignore"] },
    );
    children.add(child);
    child.on("error", () => undefined);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (events: string) =>
      events.split("\n").filter(Boolean).forEach(onFnKey),
    );
    child.on("close", () => children.delete(child));
  };

  const tray = new Electron.Tray(Electron.nativeImage.createEmpty());
  const buildMenu = () => {
    tray.setTitle(take?.mode === "meeting" ? `${APP} ●` : APP);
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
        {
          label: `${take?.mode === "meeting" ? t().menuMeetingStop : t().menuMeeting}  ${fnAllowed() ? "fn M" : registered.meeting ? "⌃⌥M" : `(${t().shortcutTaken})`}`,
          click: () => void begin("meeting"),
        },
        ...(lastDictation
          ? [
              {
                label: t().menuCopyLast,
                click: () => void Electron.clipboard.writeText(lastDictation),
              },
            ]
          : []),
        ...(fnAllowed()
          ? []
          : [
              {
                label: t().menuFnAccess,
                click: () => void Electron.systemPreferences.isTrustedAccessibilityClient(true),
              },
            ]),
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
  };
  buildMenu();
  listenForFn();
  // Before setup is done there is no vault, and nobody has asked for the 900 MB model yet.
  if (NodeFS.existsSync(setup.vault)) {
    // The Dictations page links to it before the first meeting.
    NodeFS.mkdir(meetings, { recursive: true }, () => undefined);
    // Until the model is there, Apple Speech writes alone.
    void localModel.install().catch(() => undefined);
  }

  Electron.app.on("will-quit", () => {
    Electron.globalShortcut.unregister(TASK_SHORTCUT);
    Electron.globalShortcut.unregister(DICTATE_SHORTCUT);
    Electron.globalShortcut.unregister(MEETING_SHORTCUT);
    for (const child of children) child.kill();
    tray.destroy();
  });
});
