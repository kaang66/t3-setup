// oxlint-disable effecttsgo/node-builtin-import -- plain file work and PowerShell; GhostSetup wraps the step once
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { GHOST } from "@t3tools/shared/ghost";
import * as ResEdit from "resedit";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

/** Lies in every app folder this file made, so only such a folder is ever replaced or deleted. */
const MARKER = "made-by-setup.txt";
const EN_US = { lang: 1033, codepage: 1200 };

/** The name as a Windows folder and program can hold it, or null when nothing usable is left. */
export function windowsName(name: string): string | null {
  const clean = name
    .replace(/[<>"|?*%]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "");
  if (clean === "") return null;
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean} app` : clean;
}

/** The program with another name and icon in its resources. Its code stays as it is. */
export function renameProgram(program: Buffer, name: string, icon: Buffer | null): Buffer {
  const exe = ResEdit.NtExecutable.from(program, { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(exe);
  const [version] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  if (version) {
    version.setStringValues(EN_US, {
      ProductName: name,
      FileDescription: name,
      InternalName: name,
      OriginalFilename: `${name}.exe`,
    });
    version.outputToResourceEntries(resources.entries);
  }
  if (icon) {
    const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group?.id ?? 1,
      group?.lang ?? EN_US.lang,
      ResEdit.Data.IconFile.from(icon).icons.map((one) => one.data),
    );
  }
  resources.outputResource(exe);
  return Buffer.from(exe.generate());
}

/**
 * Waits until the running app has quit, puts the new one in its place and starts it. The app
 * before comes back when the new one does not start. A folder from a download is left alone.
 */
export const WINDOWS_SWAP_SCRIPT = `
$ErrorActionPreference = 'Stop'
$old = $env:OWN_OLD; $built = $env:OWN_BUILT; $target = $env:OWN_TARGET; $name = $env:OWN_NAME
$marker = $env:OWN_MARKER; $appId = $env:OWN_APP_ID
Start-Transcript -Path (Join-Path $env:TEMP 't3-setup-restart.log') -Force | Out-Null
$exe = Join-Path $target "$name.exe"
function Running($folder) {
  @(Get-CimInstance Win32_Process | Where-Object {
    $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$folder\\", [StringComparison]::OrdinalIgnoreCase)
  })
}
# A virus scanner can hold a file of a program that has just ended.
function Move-Patiently($from, $to) {
  for ($i = 0; ; $i++) {
    try { Move-Item -LiteralPath $from -Destination $to; return }
    catch { if ($i -ge 40) { throw }; Start-Sleep -Milliseconds 500 }
  }
}
function Remove-Quietly($path) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue }
}
# Through Explorer, because a program started from here would inherit the server's environment.
function Start-Own($program) { Start-Process explorer.exe -ArgumentList ('"' + $program + '"') }
function Set-Links($folder, $title) {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($place in 'Programs', 'DesktopDirectory') {
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($place)) "$title.lnk"))
    $link.TargetPath = Join-Path $folder "$title.exe"
    $link.WorkingDirectory = $folder
    $link.Save()
  }
}

$placed = $false; $before = "$target.before"
try {
  $all = Running $old
  $ids = @($all | ForEach-Object { $_.ProcessId })
  $all | Where-Object { $ids -notcontains $_.ParentProcessId } | ForEach-Object {
    & cmd.exe /c "taskkill /PID $($_.ProcessId) >nul 2>&1"
  }
  for ($i = 0; $i -lt 100 -and @(Running $old).Count -gt 0; $i++) { Start-Sleep -Milliseconds 200 }
  Running $old | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($old -ne $target) {
    Running $target | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }

  Remove-Quietly $before
  if (Test-Path -LiteralPath $target) { Move-Patiently $target $before }
  Move-Patiently $built $target
  $placed = $true
  Start-Own $exe
  for ($i = 0; $i -lt 60 -and @(Running $target).Count -eq 0; $i++) { Start-Sleep -Milliseconds 500 }
  if (@(Running $target).Count -eq 0) { throw 'The new app did not start.' }
} catch {
  Write-Output $_
  if ($placed) { Remove-Quietly $target }
  if ((Test-Path -LiteralPath $before) -and -not (Test-Path -LiteralPath $target)) { Move-Patiently $before $target }
  Remove-Quietly (Split-Path $built)
  Start-Own $env:OWN_OLD_EXE
  Stop-Transcript | Out-Null
  exit 1
}

# From here on the new app runs; nothing below may undo that.
$ErrorActionPreference = 'Continue'
Set-Links $target $name
$key = "HKCU:\\Software\\Classes\\AppUserModelId\\$appId"
New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name DisplayName -Value $name
$oldName = [IO.Path]::GetFileNameWithoutExtension($env:OWN_OLD_EXE)
if ($old -ne $target -and (Test-Path -LiteralPath (Join-Path $old $marker))) {
  Remove-Quietly $old
  foreach ($place in 'Programs', 'DesktopDirectory') {
    Remove-Quietly (Join-Path ([Environment]::GetFolderPath($place)) "$oldName.lnk")
  }
}
Remove-Quietly $before
Remove-Quietly (Split-Path $built)
Stop-Transcript | Out-Null
`;

const encoded = (script: string) => Buffer.from(script, "utf16le").toString("base64");
const exists = (path: string) =>
  NodeFSP.stat(path).then(
    () => true,
    () => false,
  );

/** Copies the app folder under its own name, with the name and icon in the program itself. */
export async function buildOwnWindowsApp(input: {
  readonly folder: string;
  readonly program: string;
  readonly files: ReadonlyArray<string>;
  readonly name: string;
  /** Writes an .ico to the given path, or is null when the app keeps its icon. */
  readonly icon: ((out: string) => Promise<void>) | null;
  readonly programs: string;
}): Promise<{ readonly built: string; readonly target: string }> {
  const { folder, name, programs } = input;
  const target = NodePath.join(programs, name);
  if ((await exists(target)) && !(await exists(NodePath.join(target, MARKER)))) {
    throw new Error(`There is already another app called ${name}. Choose a different name.`);
  }
  await NodeFSP.mkdir(programs, { recursive: true });
  const work = await NodeFSP.mkdtemp(NodePath.join(programs, ".own-app-"));
  try {
    const built = NodePath.join(work, name);
    await NodeFSP.mkdir(built);
    // Whoever unpacks the download straight into a full folder must not get all of it copied.
    const own = await Promise.all(
      input.files
        .filter((file) => file !== input.program)
        .map(async (file) => ({
          file,
          folder: (await NodeFSP.stat(NodePath.join(folder, file))).isDirectory(),
        })),
    );
    // Robocopy instead of fs.cp, which would look into the .asar archives as if they were folders.
    const robocopy = (args: ReadonlyArray<string>) =>
      execFile("robocopy.exe", [...args, "/MT:8", "/R:3", "/W:1", "/NFL", "/NDL", "/NJH", "/NJS"], {
        windowsHide: true,
      }).catch((cause: { code?: number }) => {
        // Up to 7 says how much was copied, not that something went wrong.
        if (typeof cause.code !== "number" || cause.code > 7) throw cause;
      });
    await robocopy([folder, built, ...own.filter((one) => !one.folder).map((one) => one.file)]);
    for (const one of own.filter((entry) => entry.folder)) {
      await robocopy([NodePath.join(folder, one.file), NodePath.join(built, one.file), "/E"]);
    }
    let icon: Buffer | null = null;
    if (input.icon) {
      const ico = NodePath.join(work, "icon.ico");
      await input.icon(ico);
      icon = await NodeFSP.readFile(ico);
    }
    const program = await NodeFSP.readFile(NodePath.join(folder, input.program));
    await NodeFSP.writeFile(
      NodePath.join(built, `${name}.exe`),
      renameProgram(program, name, icon),
    );
    await NodeFSP.writeFile(NodePath.join(built, MARKER), `${GHOST.name}\r\n${input.program}\r\n`);
    return { built, target };
  } catch (cause) {
    await NodeFSP.rm(work, { recursive: true, force: true });
    throw cause;
  }
}

/** Gives the running app its name and icon and restarts it as that. */
export async function rebrandWindows(input: {
  readonly name: string;
  readonly folder: string;
  readonly files: ReadonlyArray<string>;
  readonly icon: ((out: string) => Promise<void>) | null;
}): Promise<string> {
  const name = windowsName(input.name);
  if (name === null) throw new Error("Give the app a name first.");
  const programs = NodePath.join(
    process.env.LOCALAPPDATA ?? NodePath.join(NodeOS.homedir(), "AppData", "Local"),
    "Programs",
  );
  const { built, target } = await buildOwnWindowsApp({
    folder: input.folder,
    program: NodePath.basename(process.execPath),
    files: input.files,
    name,
    icon: input.icon,
    programs,
  });
  // Two steps: a child of this server ends with it, but a grandchild lives on.
  await execFile(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand',$env:OWN_SCRIPT",
    ],
    {
      windowsHide: true,
      env: {
        ...process.env,
        OWN_SCRIPT: encoded(WINDOWS_SWAP_SCRIPT),
        OWN_OLD: input.folder,
        OWN_OLD_EXE: process.execPath,
        OWN_BUILT: built,
        OWN_TARGET: target,
        OWN_NAME: name,
        OWN_MARKER: MARKER,
        OWN_APP_ID: GHOST.appId,
      },
    },
  );
  return target;
}
