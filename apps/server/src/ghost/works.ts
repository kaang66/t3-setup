// oxlint-disable effecttsgo/node-builtin-import -- each candidate needs realpath and stat inside one async check, as the vault walk does
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ThreadId, type GhostWork, type GhostWorkKind } from "@t3tools/contracts";

import { toLocalIso } from "./dashboardParsers.ts";

/** Only types the app's file viewer can show. */
const KIND_BY_EXTENSION: Readonly<Record<string, GhostWorkKind>> = {
  pdf: "pdf",
  html: "page",
  htm: "page",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  avif: "image",
  svg: "image",
  pptx: "slides",
  odp: "slides",
  docx: "document",
  odt: "document",
  rtf: "document",
  xlsx: "sheet",
  ods: "sheet",
  mp4: "video",
  m4v: "video",
  mov: "video",
  webm: "video",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  aac: "audio",
  flac: "audio",
  ogg: "audio",
};

/** Folders of source code, page parts, and temporary files (/tmp, macOS' /private/var/folders). */
const PART_FOLDERS = new Set(
  "src source public static assets fixtures test tests __tests__ dist build coverage vendor tmp temp var scratch scratchpad".split(
    " ",
  ),
);

/** shortcut: older works drop off the page; add paging when the crate gets this full. */
const WORKS_MAX = 300;

/** One place a chat may name files: an answer, a file it changed, or a file it showed. */
export type WorkRow = {
  readonly source: "text" | "changed" | "shown";
  readonly threadId: string;
  readonly threadTitle: string;
  /** Where the chat's relative paths start. */
  readonly root: string;
  /** The answer's text, or the file's path. */
  readonly value: string | null;
};

const extensionOf = (path: string) => NodePath.extname(path).slice(1).toLowerCase();

function decoded(target: string) {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

const WINDOWS_PATH = /^[a-z]:[\\/]/i;

/** Files an answer names: Markdown link targets, code spans, and bare absolute paths. */
export function pathsInText(text: string): string[] {
  const links = [...text.matchAll(/\]\((?:<([^>\n]+)>|([^)\s]+))/g)].map((match) =>
    decoded((match[1] ?? match[2] ?? "").replace(/^file:\/\//, ""))
      .replace(/#.*$/, "")
      .replace(/^\/(?=[a-z]:\/)/i, ""),
  );
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]!.trim());
  const bare = [...text.matchAll(/(?:^|[\s"'])(~?\/[^\s`"'()<>]+)/g)].map((match) =>
    match[1]!.replace(/[.,;:!?]+$/, ""),
  );
  return [
    ...links.filter((path) => WINDOWS_PATH.test(path) || !/^[a-z][a-z\d+.-]*:/i.test(path)),
    ...[...spans, ...bare].filter((path) => /^~?\//.test(path) || WINDOWS_PATH.test(path)),
  ].filter((path) => extensionOf(path) in KIND_BY_EXTENSION);
}

const isInside = (root: string, path: string) => path.startsWith(root + NodePath.sep);

/** The file as it is on disk now, or null when it is gone or is no finished work. */
async function inspect(
  path: string,
  options: {
    readonly root: string;
    readonly forbidden: ReadonlyArray<string>;
    readonly shown: boolean;
  },
) {
  const real = await NodeFSP.realpath(path).catch(() => null);
  if (real === null) return null;
  const kind = KIND_BY_EXTENSION[extensionOf(real)];
  if (kind === undefined) return null;
  const realOr = (folder: string) => NodeFSP.realpath(folder).catch(() => folder);
  const forbidden = await Promise.all(options.forbidden.map(realOr));
  if (forbidden.some((folder) => isInside(folder, real))) return null;
  // A chat may run in a hidden worktree folder, so only what lies below its root is judged.
  const root = await realOr(options.root);
  const folders = NodePath.dirname(isInside(root, real) ? NodePath.relative(root, real) : real)
    .split(NodePath.sep)
    .filter((folder) => folder !== "" && folder !== ".");
  if (folders.some((folder) => folder.startsWith(".") || folder === "node_modules")) return null;
  if (!options.shown && folders.some((folder) => PART_FOLDERS.has(folder.toLowerCase()))) {
    return null;
  }
  const stat = await NodeFSP.stat(real).catch(() => null);
  return stat?.isFile() ? { real, kind, stat } : null;
}

/** Works and how each was found, so one can be checked again before it is served. */
export function makeWorks(forbidden: ReadonlyArray<string>, home = NodeOS.homedir()) {
  let known = new Map<string, { work: GhostWork; root: string; shown: boolean }>();
  return {
    /** `rows` run from the oldest to the newest: a work belongs to the chat that named it first. */
    async list(rows: ReadonlyArray<WorkRow>): Promise<GhostWork[]> {
      const candidates = new Map<string, WorkRow & { shown: boolean }>();
      for (const row of rows) {
        if (row.value === null) continue;
        const shown = row.source === "shown";
        for (const path of row.source === "text" ? pathsInText(row.value) : [row.value]) {
          const full = NodePath.resolve(row.root, path.replace(/^~(?=\/)/, home));
          const earlier = candidates.get(full);
          if (earlier) earlier.shown ||= shown;
          else candidates.set(full, { ...row, shown });
        }
      }
      const found = await Promise.all(
        [...candidates].map(async ([path, { root, shown, threadId, threadTitle }]) => {
          const file = await inspect(path, { root, forbidden, shown });
          if (file === null) return [];
          const work: GhostWork = {
            id: NodeCrypto.createHash("sha256").update(file.real).digest("hex").slice(0, 32),
            name: NodePath.basename(file.real),
            kind: file.kind,
            path: file.real,
            sizeBytes: file.stat.size,
            modifiedAt: toLocalIso(file.stat.mtime),
            threadId: ThreadId.make(threadId),
            threadTitle,
          };
          return [{ work, root, shown }];
        }),
      );
      // Two paths can lead to one file through a link; the chat that named it first keeps it.
      const unique = new Map<string, (typeof found)[number][number]>();
      for (const entry of found.flat()) {
        if (!unique.has(entry.work.id)) unique.set(entry.work.id, entry);
      }
      const newest = [...unique.values()]
        .sort((a, b) => Date.parse(b.work.modifiedAt) - Date.parse(a.work.modifiedAt))
        .slice(0, WORKS_MAX);
      known = new Map(newest.map((entry) => [entry.work.id, entry]));
      return newest.map(({ work }) => work);
    },
    has: (id: string) => known.has(id),
    /** The listed work, unless its file is gone or now points somewhere it may not. */
    async find(id: string): Promise<GhostWork | null> {
      const entry = known.get(id);
      if (entry === undefined) return null;
      const file = await inspect(entry.work.path, { ...entry, forbidden });
      return file?.real === entry.work.path ? entry.work : null;
    },
  };
}
