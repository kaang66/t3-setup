// oxlint-disable effecttsgo/node-builtin-import -- the vault walk needs Dirents, realpath and stat inside one async scan, as WorkspaceEntries does
import * as NodeBuffer from "node:buffer";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  GhostVaultError,
  type GhostVaultGraph,
  type GhostVaultNoteRef,
  type GhostVaultReadResult,
} from "@t3tools/contracts";

import { toLocalIso } from "./dashboardParsers.ts";

import { onWindows } from "./home.ts";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

/**
 * Lexical check of a client path relative to the vault. "" is the vault root.
 * Rejects absolute paths, "..", and hidden segments (.obsidian, .trash, .claude-runs).
 */
export function normalizeVaultPath(input: string): string {
  if (input.includes("\0") || input.includes("\\")) {
    throw new GhostVaultError({
      reason: "outside_vault",
      message: "Path contains an invalid character.",
    });
  }
  if (NodePath.posix.isAbsolute(input) || input.startsWith("~")) {
    throw new GhostVaultError({
      reason: "outside_vault",
      message: "Path must be relative to the vault.",
    });
  }
  const segments = input.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.includes("..")) {
    throw new GhostVaultError({ reason: "outside_vault", message: "Path leaves the vault." });
  }
  if (segments.some((s) => s.startsWith("."))) {
    throw new GhostVaultError({ reason: "hidden", message: "Hidden folders are not shown." });
  }
  return segments.join("/");
}

const isInside = (root: string, candidate: string) =>
  candidate === root || candidate.startsWith(`${root}${NodePath.sep}`);

export type VaultOptions = {
  readonly root: string;
  /** Never readable, even if linked into the vault. */
  readonly forbidden: ReadonlyArray<string>;
};

async function realRoot(options: VaultOptions) {
  try {
    return await NodeFSP.realpath(options.root);
  } catch {
    throw new GhostVaultError({
      reason: "not_found",
      message: `Vault not found at ${options.root}.`,
    });
  }
}

/** Resolves a checked relative path and verifies that its real path stays in the vault. */
export async function resolveInVault(options: VaultOptions, input: string) {
  const relative = normalizeVaultPath(input);
  const root = await realRoot(options);
  let real: string;
  try {
    real = await NodeFSP.realpath(NodePath.join(root, relative));
  } catch {
    throw new GhostVaultError({ reason: "not_found", message: `Not found: ${relative || "/"}.` });
  }
  if (!isInside(root, real))
    throw new GhostVaultError({ reason: "outside_vault", message: "Path leaves the vault." });
  const forbidden = await Promise.all(
    options.forbidden.map((dir) => NodeFSP.realpath(dir).catch(() => dir)),
  );
  if (forbidden.some((dir) => isInside(dir, real))) {
    throw new GhostVaultError({ reason: "outside_vault", message: "Path is not readable." });
  }
  // Every segment below the root must also be visible once symlinks are resolved.
  if (
    NodePath.relative(root, real)
      .split(NodePath.sep)
      .some((s) => s.startsWith("."))
  ) {
    throw new GhostVaultError({ reason: "hidden", message: "Hidden folders are not shown." });
  }
  return { root, relative, real };
}

const noteTitle = (relative: string) => NodePath.posix.basename(relative, ".md");
const noteFolder = (relative: string) => {
  const dir = NodePath.posix.dirname(relative);
  return dir === "." ? "" : dir;
};

const noteRef = (relative: string, mtime: Date): GhostVaultNoteRef => ({
  path: relative,
  title: noteTitle(relative),
  modifiedAt: toLocalIso(mtime),
  folder: noteFolder(relative),
});

export async function listVaultDir(options: VaultOptions, dir: string) {
  const { root, real } = await resolveInVault(options, dir);
  const entries = await NodeFSP.readdir(real, { withFileTypes: true });
  const dirs: string[] = [];
  const notes: GhostVaultNoteRef[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = NodePath.join(real, entry.name);
    const relative = NodePath.relative(root, full).split(NodePath.sep).join("/");
    // Symlinks are skipped in listings; reading one still goes through resolveInVault.
    if (entry.isDirectory()) dirs.push(relative);
    else if (entry.isFile() && entry.name.endsWith(".md")) {
      const stat = await NodeFSP.stat(full);
      notes.push(noteRef(relative, stat.mtime));
    }
  }
  dirs.sort((a, b) => a.localeCompare(b));
  notes.sort((a, b) => a.title.localeCompare(b.title));
  return { dirs, notes };
}

/** `text` is null until something needs it, and stays null while the file cannot be read. */
type IndexedNote = { ref: GhostVaultNoteRef; mtimeMs: number; text: string | null };

/** macOS may hand out a file name with its umlauts decomposed; note text mostly has them composed. */
const searchKey = (text: string) => text.normalize("NFC").toLowerCase();

/**
 * All visible notes with their text, cached by mtime. The vault is a few hundred notes
 * (about 11 MB), so a full scan per search stays cheap.
 * shortcut: no inverted index; add one if the vault grows past a few thousand notes.
 */
export function makeVaultIndex(options: VaultOptions) {
  const cache = new Map<string, IndexedNote>();

  async function walk(root: string, dir: string, out: Array<{ full: string; relative: string }>) {
    const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch((cause: unknown) => {
      // A folder that vanished or is locked must not hide every other note.
      if (dir === root) throw cause;
      return [];
    });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) await walk(root, full, out);
      else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push({ full, relative: NodePath.relative(root, full).split(NodePath.sep).join("/") });
      }
    }
  }

  /** Names and times only: reading the text would make iCloud download every note it has offloaded. */
  async function list(): Promise<IndexedNote[]> {
    const root = await realRoot(options);
    const files: Array<{ full: string; relative: string }> = [];
    await walk(root, root, files);
    const seen = new Set<string>();
    const notes: IndexedNote[] = [];
    for (const file of files) {
      seen.add(file.relative);
      const stat = await NodeFSP.stat(file.full).catch(() => null);
      if (!stat) continue;
      let note = cache.get(file.relative);
      if (!note || note.mtimeMs !== stat.mtimeMs) {
        note = { ref: noteRef(file.relative, stat.mtime), mtimeMs: stat.mtimeMs, text: null };
        cache.set(file.relative, note);
      }
      notes.push(note);
    }
    for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
    return notes;
  }

  async function all(): Promise<IndexedNote[]> {
    const notes = await list();
    for (const note of notes) {
      note.text ??= await NodeFSP.readFile(NodePath.join(options.root, note.ref.path), "utf8").then(
        (text) => text.normalize("NFC"),
        () => null,
      );
    }
    return notes;
  }

  return {
    /** Every readable note with its text. */
    async texts() {
      return (await all()).flatMap(({ ref, text }) => (text === null ? [] : { ref, text }));
    },

    async recent(limit: number) {
      return (await list())
        .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, limit)
        .map((n) => n.ref);
    },

    async search(query: string, limit: number) {
      const words = searchKey(query).split(/\s+/).filter(Boolean);
      const scored = (await all()).flatMap((note) => {
        const title = searchKey(note.ref.title);
        const text = (note.text ?? "").toLowerCase();
        if (!words.every((w) => title.includes(w) || text.includes(w))) return [];
        const score = words.reduce(
          (s, w) => s + (title.includes(w) ? 10 : 0) + (text.includes(w) ? 1 : 0),
          0,
        );
        return [{ note, score }];
      });
      return scored
        .toSorted((a, b) => b.score - a.score || b.note.mtimeMs - a.note.mtimeMs)
        .slice(0, limit)
        .map((s) => s.note.ref);
    },

    async read(path: string): Promise<GhostVaultReadResult> {
      if (!path.endsWith(".md"))
        throw new GhostVaultError({
          reason: "not_a_note",
          message: "Only notes (.md) can be read.",
        });
      const { relative, real } = await resolveInVault(options, path);
      const [markdown, stat] = await Promise.all([
        NodeFSP.readFile(real, "utf8"),
        NodeFSP.stat(real),
      ]).catch((cause: unknown) => {
        throw new GhostVaultError({
          reason: "read_failed",
          message: `Could not read ${relative}: ${String(cause)}`,
        });
      });
      const notes = await all();
      const paths = notes.map((n) => n.ref.path);
      const linked = linkResolver(paths);
      const self = paths.indexOf(relative);
      const backlinks = notes
        .filter((n, i) => i !== self && linked(n.text ?? "").includes(self))
        .map((n) => n.ref.path)
        .toSorted();
      return {
        path: relative,
        title: noteTitle(relative),
        markdown,
        modifiedAt: toLocalIso(stat.mtime),
        backlinks,
        version: textVersion(markdown),
      };
    },

    /** Notes and resolved [[wikilinks]], the way Obsidian's graph draws them. */
    async graph(): Promise<GhostVaultGraph> {
      const notes = (await all()).map((n) => n.ref.path).toSorted();
      return { notes, links: graphLinks(notes, (path) => cache.get(path)?.text ?? "") };
    },
  };
}

/**
 * Obsidian resolves `[[Name]]` by file name anywhere in the vault (shortest path wins) and
 * `[[Folder/Name]]` by path. The result maps a text (composed umlauts, NFC) to the indexes of the notes it links to.
 * shortcut: links inside code blocks and markdown `[x](y.md)` links are ignored; add them if
 * the graph misses edges Obsidian shows.
 */
function linkResolver(notes: ReadonlyArray<string>): (text: string) => number[] {
  const byPath = new Map<string, number>();
  const byName = new Map<string, number>();
  notes.forEach((path, index) => {
    byPath.set(searchKey(path.replace(/\.md$/, "")), index);
    const name = searchKey(noteTitle(path));
    const existing = byName.get(name);
    if (existing === undefined || notes[existing]!.length > path.length) byName.set(name, index);
  });
  return (text) =>
    // A backslash ends the target too: inside a table Obsidian writes `[[Name\|alias]]`.
    [...text.matchAll(/\[\[([^\]|#^\n\\]+)/g)].flatMap((m) => {
      const target = m[1]!.trim().replace(/\.md$/, "").toLowerCase();
      return byPath.get(target) ?? byName.get(NodePath.posix.basename(target)) ?? [];
    });
}

/** Each link between two notes once, in either direction. */
export function graphLinks(
  notes: ReadonlyArray<string>,
  textOf: (path: string) => string,
): Array<readonly [number, number]> {
  const linked = linkResolver(notes);
  const seen = new Set<string>();
  const links: Array<readonly [number, number]> = [];
  notes.forEach((path, from) => {
    for (const to of linked(textOf(path))) {
      if (to === from) continue;
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push([from, to]);
    }
  });
  return links;
}

export const textVersion = (text: string) =>
  NodeCrypto.createHash("sha1").update(text).digest("hex");

const vaultWriteError = (relative: string, cause: unknown) =>
  new GhostVaultError({
    reason: "write_failed",
    message: `Could not save ${relative || "/"}: ${String(cause)}`,
    cause,
  });

/**
 * Replaces a note's text only if it still matches `baseVersion`, through a hidden temp file and a
 * rename, so Obsidian and iCloud never see a half-written note.
 */
export async function saveVaultNote(
  options: VaultOptions,
  input: { readonly path: string; readonly markdown: string; readonly baseVersion: string },
) {
  if (!input.path.endsWith(".md"))
    throw new GhostVaultError({ reason: "not_a_note", message: "Only notes (.md) can be saved." });
  const { relative, real } = await resolveInVault(options, input.path);
  const [bytes, stat] = await Promise.all([NodeFSP.readFile(real), NodeFSP.stat(real)]).catch(
    (cause: unknown) => {
      throw vaultWriteError(relative, cause);
    },
  );
  if (!stat.isFile())
    throw new GhostVaultError({ reason: "not_a_note", message: "Only notes (.md) can be saved." });
  if (!NodeBuffer.isUtf8(bytes))
    throw vaultWriteError(relative, "The note is not UTF-8, saving would damage its characters.");
  const current = bytes.toString("utf8");
  const conflict = new GhostVaultError({
    reason: "conflict",
    message: `${relative} changed on disk since it was opened.`,
  });
  if (textVersion(current) !== input.baseVersion) throw conflict;
  // A browser textarea hands back LF only; keep the note's own line endings.
  const markdown = current.includes("\r\n")
    ? input.markdown.replace(/\r?\n/g, "\r\n")
    : input.markdown;
  const temp = NodePath.join(
    NodePath.dirname(real),
    `.${NodePath.basename(real)}.ghost-${NodeCrypto.randomUUID()}`,
  );
  try {
    // cp keeps the Finder tags, which Node's own copy drops.
    if (onWindows) await NodeFSP.copyFile(real, temp);
    else await execFile("/bin/cp", ["-p", real, temp]);
    // The rename would make the note look newly created. On macOS a time set before a file's
    // creation date moves that date back, and the write below brings the change time to now.
    await NodeFSP.utimes(temp, stat.birthtime, stat.birthtime);
    await NodeFSP.writeFile(temp, markdown, { encoding: "utf8", flag: "r+" });
    await NodeFSP.truncate(temp, Buffer.byteLength(markdown));
    // Obsidian or iCloud may have written while the new text went to the temporary file.
    if (!(await NodeFSP.readFile(real)).equals(bytes)) throw conflict;
    await NodeFSP.rename(temp, real);
  } catch (cause) {
    await NodeFSP.rm(temp, { force: true });
    throw cause === conflict ? conflict : vaultWriteError(relative, cause);
  }
  const saved = await NodeFSP.stat(real);
  return { version: textVersion(markdown), modifiedAt: toLocalIso(saved.mtime) };
}

/** Characters Obsidian refuses in a note name, plus path separators. */
const BAD_NOTE_NAME = /[\\/:*?"<>|#^[\]\0]/;

/** Creates an empty note `title`.md in an existing vault folder; never replaces a file. */
export async function createVaultNote(
  options: VaultOptions,
  input: { readonly dir: string; readonly title: string },
) {
  const title = input.title.trim().replace(/\.md$/i, "");
  if (title === "" || title.startsWith(".") || BAD_NOTE_NAME.test(title)) {
    throw new GhostVaultError({
      reason: "invalid_name",
      message: 'A note name cannot start with "." or contain / \\ : * ? " < > | # ^ [ ].',
    });
  }
  const folder = await resolveInVault(options, input.dir);
  if (!(await NodeFSP.stat(folder.real)).isDirectory())
    throw new GhostVaultError({
      reason: "not_found",
      message: `Not a folder: ${folder.relative}.`,
    });
  const relative = folder.relative === "" ? `${title}.md` : `${folder.relative}/${title}.md`;
  try {
    // "wx" fails if anything, a symlink included, already has this name.
    await NodeFSP.writeFile(NodePath.join(folder.real, `${title}.md`), "", { flag: "wx" });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "EEXIST")
      throw new GhostVaultError({ reason: "exists", message: `${relative} already exists.` });
    throw vaultWriteError(relative, cause);
  }
  return { path: relative };
}
