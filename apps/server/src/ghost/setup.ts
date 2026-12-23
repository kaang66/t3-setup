// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- plain file work and three macOS tools; GhostSetup wraps each step once
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import type { GhostSettings, GhostSetupInput } from "@t3tools/contracts";

import { localDay } from "./dashboardParsers.ts";
import { appBundle, ghostHelper, onWindows, windowsFolder } from "./home.ts";
import { rebrandWindows } from "./ownAppWindows.ts";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

type Chosen = Pick<GhostSettings, "appName" | "ownerName" | "leaders" | "features">;

const SWITCH_LINES = {
  report: "Morning report: a report in `Reports/` every morning, by the `night-shift` skill",
  calendar: "Calendar: the Mac's calendar on the home page",
  health: "Health: steps and sleep from the iPhone, see the `phone-health` skill",
  memory: "Memory: keep notes in `Memory/`",
  voice: "Voice: they may talk instead of typing",
  mac: "Mac control: you may use the `mac-control` tool to operate other apps, in the background",
} satisfies Record<keyof GhostSettings["features"], string>;

/** The page the app keeps for the AIs: names and switches, rewritten by every setup. */
export function setupNote(settings: Chosen): string {
  const lines = (on: boolean) =>
    Object.entries(SWITCH_LINES).flatMap(([key, line]) =>
      settings.features[key as keyof typeof SWITCH_LINES] === on ? [`- ${line}`] : [],
    );
  const [on, off] = [lines(true), lines(false)];
  return [
    "# Setup",
    "",
    "Written by the app. Changes go through Settings, not into this file.",
    "",
    `- The app is called ${settings.appName || "T3 Setup"}, and so are you when the user calls you by a name.`,
    ...(settings.ownerName ? [`- The user is called ${settings.ownerName}.`] : []),
    `- These AIs may lead: ${settings.leaders.join(", ")}.`,
    ...(on.length > 0 ? ["", "Switched on:", ...on] : []),
    ...(off.length > 0 ? ["", "Switched off, do not do it and do not offer it:", ...off] : []),
    "",
  ].join("\n");
}

/** The archivist of 1.0.x, before the notes search. Nobody edited it if it still has this hash. */
const FIRST_ARCHIVIST = "03c1ceade67e5ec90a1f31858895661b1653c7d4ffa2d38a6e32fb01df31c970";

/** Copies the shipped folder. Files that are already there belong to the user and stay. */
export async function writeAssistantFolder(
  home: string,
  settings: Chosen,
  about: string,
  template = ghostHelper("assistant"),
): Promise<void> {
  const fill = (text: string) =>
    (onWindows ? text.replaceAll("`Look/tool/look`", "`Look/tool/look.cmd`") : text).replace(
      /\{\{(owner|about)\}\}/g,
      (_, key: string) =>
        key === "owner" ? settings.ownerName || "the user" : about || "Nothing noted yet.",
    );
  const notes = NodePath.join(home, "Memory/about-me.md");
  const known = await NodeFSP.readFile(notes, "utf8").catch(() => null);
  const archivist = NodePath.join(home, ".claude/agents/archivist.md");
  const kept = await NodeFSP.readFile(archivist).catch(() => null);
  if (kept && NodeCrypto.createHash("sha256").update(kept).digest("hex") === FIRST_ARCHIVIST)
    await NodeFSP.rm(archivist);
  for (const entry of await NodeFSP.readdir(template, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === ".DS_Store") continue;
    const from = NodePath.join(entry.parentPath, entry.name);
    const to = NodePath.join(home, NodePath.relative(template, from));
    await NodeFSP.mkdir(NodePath.dirname(to), { recursive: true });
    await NodeFSP.writeFile(to, fill(await NodeFSP.readFile(from, "utf8")), { flag: "wx" }).catch(
      (cause: NodeJS.ErrnoException) => {
        if (cause.code !== "EEXIST") throw cause;
      },
    );
  }
  if (known !== null && about && !known.includes(about)) {
    await NodeFSP.appendFile(notes, `\n${localDay(new Date())}: ${about}\n`);
  }
  await NodeFSP.mkdir(NodePath.join(home, "Reports"), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(home, "Setup.md"), setupNote(settings));
}

/**
 * Puts the Mac control helper into the assistant folder: a new name or version of the app changes
 * the app's path, and macOS would forget the permissions of a helper that changes with it.
 */
export async function writeMacControl(home: string, ask: boolean): Promise<void> {
  const tools = NodePath.join(home, ".tools");
  const helper = NodePath.join(tools, "AssistantControl.app");
  await NodeFSP.mkdir(tools, { recursive: true });
  if (!(await NodeFSP.stat(helper).catch(() => null))) {
    await execFile("/bin/cp", ["-R", ghostHelper("AssistantControl.app"), helper]);
  }
  await NodeFSP.copyFile(ghostHelper("mac-control.mjs"), NodePath.join(tools, "mac-control.mjs"));
  await NodeFSP.writeFile(
    NodePath.join(tools, "mac-control.sh"),
    `#!/bin/sh\n# Written by the app at every start: its own Node runs the tool.\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "$(dirname "$0")/mac-control.mjs"\n`,
    { mode: 0o755 },
  );
  if (!ask) return;
  const input = NodePath.join(tools, "ask.json");
  await NodeFSP.writeFile(input, JSON.stringify({ action: "status", ask: true }));
  // In the background and in its own name, so macOS asks for the helper and not for the app.
  await execFile("/usr/bin/open", [
    "-g",
    "-n",
    "-a",
    helper,
    "--args",
    "--in",
    input,
    "--out",
    NodePath.join(tools, "asked.json"),
  ]);
}

/** The tool finds the picture model's runtime among the server's own modules. */
const lookModules = import.meta.filename;

function runLook(tool: string, args: ReadonlyArray<string>) {
  const [command, first] = onWindows
    ? [process.execPath, [NodePath.join(tool, "look.mjs")]]
    : [NodePath.join(tool, "look"), []];
  return execFile(command, [...first, ...args], {
    timeout: 120_000,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", LOOK_MODULES: lookModules },
  });
}

/** Lets the look chat call the tool on Windows. Rewritten at every start, because the app moves. */
export async function writeLookCommand(home: string): Promise<void> {
  const tool = NodePath.join(home, "Look", "tool");
  if (!onWindows || !(await NodeFSP.stat(tool).catch(() => null))) return;
  await NodeFSP.writeFile(
    NodePath.join(tool, "look.cmd"),
    [
      "@echo off",
      "chcp 65001 >nul",
      "setlocal",
      "set ELECTRON_RUN_AS_NODE=1",
      `set "LOOK_MODULES=${lookModules}"`,
      `"${process.execPath}" "%~dp0look.mjs" %*`,
      "",
    ].join("\r\n"),
  );
}

/** Files of a look that survive a new one: earlier looks and the tool. */
const LOOK_KEEP = new Set(["earlier", "tool", ".DS_Store"]);

/** Moves the look before to `earlier` and puts the tool in place for the next one. */
async function startLook(home: string): Promise<{ readonly look: string; readonly tool: string }> {
  const look = NodePath.join(home, "Look");
  const old = (await NodeFSP.readdir(look).catch(() => [] as string[])).filter(
    (name) => !LOOK_KEEP.has(name),
  );
  if (old.length > 0) {
    const now = new Date();
    const earlier = NodePath.join(
      look,
      "earlier",
      `${localDay(now)} ${now.toTimeString().slice(0, 8).replaceAll(":", "-")}`,
    );
    await NodeFSP.mkdir(earlier, { recursive: true });
    for (const name of old) {
      await NodeFSP.rename(NodePath.join(look, name), NodePath.join(earlier, name));
    }
  }
  // Kept beside the look: its path inside the app changes when the app gets its own name.
  const tool = NodePath.join(look, "tool");
  await NodeFSP.mkdir(NodePath.join(tool, "passes"), { recursive: true });
  if (onWindows) {
    await NodeFSP.copyFile(ghostHelper("look.mjs"), NodePath.join(tool, "look.mjs"));
    await NodeFSP.copyFile(ghostHelper("subject.onnx"), NodePath.join(tool, "subject.onnx"));
    await writeLookCommand(home);
  } else {
    await NodeFSP.rm(NodePath.join(tool, "look"), { force: true });
    await NodeFSP.copyFile(ghostHelper("look"), NodePath.join(tool, "look"));
    await NodeFSP.chmod(NodePath.join(tool, "look"), 0o755);
  }
  await NodeFSP.copyFile(ghostHelper("preview.html"), NodePath.join(tool, "preview.html"));
  await NodeFSP.cp(ghostHelper("passes"), NodePath.join(tool, "passes"), { recursive: true });
  return { look, tool };
}

/** Puts on the finished look the app ships with. */
export async function takeReadyLook(home: string): Promise<void> {
  const { look } = await startLook(home);
  await NodeFSP.cp(ghostHelper("ready-look"), look, { recursive: true });
}

/** Saves the photos and makes a first look of them. */
export async function draftLook(
  home: string,
  input: Pick<GhostSetupInput, "photos" | "wish">,
  initial: string,
): Promise<void> {
  const { look, tool } = await startLook(home);
  await NodeFSP.mkdir(NodePath.join(look, "photos"));
  const photos = await Promise.all(
    input.photos.map(async ({ mimeType, base64 }, index) => {
      const path = NodePath.join(look, "photos", `${index + 1}.${mimeType.slice(6)}`);
      await NodeFSP.writeFile(path, Buffer.from(base64, "base64"));
      return path;
    }),
  );
  if (input.wish) await NodeFSP.writeFile(NodePath.join(look, "wish.txt"), `${input.wish}\n`);
  await runLook(tool, ["draft", look, NodePath.join(tool, "passes"), initial, ...photos]);
}

/** The name as Finder can hold it, or null when nothing usable is left. */
export function bundleName(name: string): string | null {
  const clean = name
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}/:\\]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "");
  return clean === "" ? null : clean;
}

const plist = (bundle: string) => NodePath.join(bundle, "Contents/Info.plist");
const readPlist = (bundle: string, key: string) =>
  execFile("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", plist(bundle)]).then(
    ({ stdout }) => stdout.trim(),
    () => null,
  );
const setPlist = (bundle: string, key: string, value: string) =>
  execFile("/usr/bin/plutil", ["-replace", key, "-string", value, plist(bundle)]);

/** Electron looks for its helpers under the name of the app, so they are renamed with it. */
async function renameHelpers(bundle: string, from: string, to: string) {
  const frameworks = NodePath.join(bundle, "Contents/Frameworks");
  for (const entry of await NodeFSP.readdir(frameworks)) {
    if (!entry.startsWith(`${from} Helper`) || !entry.endsWith(".app")) continue;
    const old = entry.slice(0, -4);
    const name = to + old.slice(from.length);
    const helper = NodePath.join(frameworks, `${name}.app`);
    await NodeFSP.rename(NodePath.join(frameworks, entry), helper);
    const macos = NodePath.join(helper, "Contents/MacOS");
    await NodeFSP.rename(NodePath.join(macos, old), NodePath.join(macos, name));
    for (const key of ["CFBundleExecutable", "CFBundleName", "CFBundleDisplayName"]) {
      await setPlist(helper, key, name);
    }
  }
}

async function makeIcon(png: string, icns: string, work: string) {
  const set = NodePath.join(work, "icon.iconset");
  await NodeFSP.mkdir(set);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const out = NodePath.join(set, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`);
      await execFile("/usr/bin/sips", ["-z", pixels, pixels, png, "--out", out]);
    }
  }
  await execFile("/usr/bin/iconutil", ["-c", "icns", "-o", icns, set]);
}

const writable = (path: string) =>
  NodeFSP.access(path, NodeFSP.constants.W_OK).then(
    () => true,
    () => false,
  );

/**
 * Makes a copy of an app with its own name and icon and returns it with its later place. The copy
 * shares its blocks with the original on APFS, and an ad-hoc signature needs no developer tools.
 */
export async function buildOwnApp(input: {
  readonly bundle: string;
  readonly name: string;
  readonly icon: string;
  readonly folder: string;
}): Promise<{ readonly built: string; readonly target: string }> {
  const { bundle, name, folder } = input;
  const id = await readPlist(bundle, "CFBundleIdentifier");
  const target = NodePath.join(folder, `${name}.app`);
  if (await NodeFSP.stat(target).catch(() => null)) {
    // Only a former self may be replaced; "Photos" as a name must not cost anyone their Photos.
    if (id === null || (await readPlist(target, "CFBundleIdentifier")) !== id) {
      throw new Error(`There is already another app called ${name}. Choose a different name.`);
    }
  }
  const work = await NodeFSP.mkdtemp(NodePath.join(folder, ".own-app-"));
  try {
    const built = NodePath.join(work, `${name}.app`);
    await execFile("/bin/cp", ["-Rc", bundle, built]).catch(async () => {
      // No clones across volumes.
      await NodeFSP.rm(built, { recursive: true, force: true });
      await execFile("/bin/cp", ["-R", bundle, built]);
    });
    await execFile("/usr/bin/xattr", ["-cr", built]);
    const before = (await readPlist(built, "CFBundleName")) ?? "";
    if (before !== name) await renameHelpers(built, before, name);
    await setPlist(built, "CFBundleName", name);
    await setPlist(built, "CFBundleDisplayName", name);
    if (await NodeFSP.stat(input.icon).catch(() => null)) {
      await makeIcon(input.icon, NodePath.join(built, "Contents/Resources/icon.icns"), work);
    }
    await execFile("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", built]);
    await execFile("/usr/bin/codesign", ["--verify", "--deep", "--strict", built]);
    return { built, target };
  } catch (cause) {
    await NodeFSP.rm(work, { recursive: true, force: true });
    throw cause;
  }
}

/**
 * Waits until the running app has quit, puts the new one in its place and opens it. The app before
 * goes to the Trash, and comes back when the new one does not open.
 */
export const SWAP_SCRIPT = `
main="$1"; built="$2"; target="$3"; old="$4"; trash="$5"
kill -TERM "$main" 2>/dev/null
for _ in $(seq 1 300); do kill -0 "$main" 2>/dev/null || break; sleep 0.1; done
if kill -0 "$main" 2>/dev/null; then rm -rf "$(dirname "$built")"; exit 1; fi
mkdir -p "$trash"
[ -e "$target" ] && [ "$target" != "$old" ] && mv "$target" "$trash/replaced.app"
# An app started right from the download runs from a read-only copy that cannot be moved.
moved=1; mv "$old" "$trash/before.app" || moved=""
placed=""; [ ! -e "$target" ] && mv "$built" "$target" && placed=1
rm -rf "$(dirname "$built")"
if [ -n "$placed" ] && open "$target"; then exit 0; fi
[ -n "$placed" ] && rm -rf "$target"
[ -n "$moved" ] && mv "$trash/before.app" "$old"
open "$old"
`;

/** The app's main process: the outermost ancestor that runs from the bundle. */
async function mainProcess(bundle: string): Promise<number | null> {
  let found: number | null = null;
  for (let pid = process.pid; pid > 1;) {
    const { stdout } = await execFile("/bin/ps", ["-o", "ppid=,comm=", "-p", String(pid)]);
    const row = /^\s*(\d+)\s+(.*)$/.exec(stdout.trim());
    if (!row) break;
    if (row[2]!.startsWith(`${bundle}/`)) found = pid;
    pid = Number(row[1]);
  }
  return found;
}

/** Gives the running app its name and icon and restarts it as that. Null outside a packaged app. */
export async function rebrand(home: string, name: string): Promise<string | null> {
  const clean = bundleName(name);
  if (windowsFolder !== null) {
    const png = NodePath.join(home, "Look", "icon.png");
    return rebrandWindows({
      name: clean ?? "",
      folder: windowsFolder,
      files: (await NodeFSP.readFile(ghostHelper("files.txt"), "utf8"))
        .split(/\r?\n/)
        .filter(Boolean),
      icon: (await NodeFSP.stat(png).catch(() => null))
        ? async (out) =>
            void (await runLook(NodePath.join(home, "Look", "tool"), ["ico", png, out]))
        : null,
    });
  }
  if (appBundle === null) return null;
  if (clean === null) throw new Error("Give the app a name first.");
  const main = await mainProcess(appBundle);
  if (main === null) return null;
  let folder = "/Applications";
  if (!(await writable(folder))) {
    folder = NodePath.join(NodeOS.homedir(), "Applications");
    await NodeFSP.mkdir(folder, { recursive: true });
  }
  const { built, target } = await buildOwnApp({
    bundle: appBundle,
    name: clean,
    icon: NodePath.join(home, "Look/icon.png"),
    folder,
  });
  const trash = NodePath.join(NodeOS.homedir(), ".Trash", `${clean} before ${Date.now()}`);
  NodeChildProcess.spawn(
    "/bin/sh",
    ["-c", SWAP_SCRIPT, "swap", String(main), built, target, appBundle, trash],
    { detached: true, stdio: "ignore" },
  ).unref();
  return target;
}
