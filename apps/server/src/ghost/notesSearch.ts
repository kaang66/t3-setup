// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- the model runs on its own worker thread and note files are plain disk work, outside the Effect runtime like speech/cleanup
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import type { GhostNotesHit } from "@t3tools/contracts";

import { rawAsset } from "../rawAsset.ts";
import { ghostHelper } from "./home.ts";
import type { makeVaultIndex } from "./vault.ts";

const CHUNK_CHARS = 1_200;
const WAIT_FOR_VECTORS_MS = 8_000;
const IDLE_MS = 5 * 60_000;
const CANDIDATES = 50;
const PER_NOTE = 2;
const SAVE_EVERY = 200;
/** Files that tell the AI how to work, not what is known. */
const NOT_NOTES = new Set(["AGENTS.md", "CLAUDE.md"]);

type Chunk = {
  readonly heading: string;
  readonly line: number;
  readonly text: string;
  /** The text with its title and heading, as the model reads it. */
  readonly passage: string;
  readonly hash: string;
  readonly words: ReadonlyArray<string>;
};

const wordsOf = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** Cuts a note at its headings, and long sections at a line break near the size limit. */
export function chunkNote(title: string, markdown: string): Chunk[] {
  const chunks: Chunk[] = [];
  let heading = "";
  let start = 1;
  let lines: string[] = [];
  const close = (next: number) => {
    const body = lines.join("\n").trim();
    if (body) {
      const passage = `passage: ${title}${heading ? ` > ${heading}` : ""}\n${body}`;
      chunks.push({
        heading,
        line: start,
        text: body,
        passage,
        hash: NodeCrypto.createHash("sha256").update(passage).digest("base64url").slice(0, 22),
        words: wordsOf(passage.slice(9)),
      });
    }
    lines = [];
    start = next;
  };
  let size = 0;
  for (const [index, line] of markdown.split(/\r?\n/).entries()) {
    const found = /^#{1,6}\s+(.+)$/.exec(line)?.[1];
    if (found !== undefined || size + line.length > CHUNK_CHARS) {
      close(index + 1);
      size = 0;
    }
    if (found !== undefined) heading = found.trim();
    // One line can be a whole page of prose.
    for (let at = 0; at === 0 || at < line.length; at += CHUNK_CHARS) {
      if (at > 0) close(index + 1);
      lines.push(line.slice(at, at + CHUNK_CHARS));
    }
    size += line.length % CHUNK_CHARS;
  }
  close(0);
  return chunks;
}

/** BM25 over the chunks. A longer word also counts inside a compound: Schlüssel in Ersatzschlüssel. */
function keywordScores(query: string, chunks: ReadonlyArray<Chunk>): number[] {
  const scores = chunks.map(() => 0);
  const average = chunks.reduce((sum, { words }) => sum + words.length, 0) / (chunks.length || 1);
  for (const term of new Set(wordsOf(query))) {
    const hits = chunks.map(
      ({ words }) =>
        words.filter((word) => word === term || (term.length >= 4 && word.includes(term))).length,
    );
    const inChunks = hits.filter((count) => count > 0).length;
    const rarity = Math.log(1 + (chunks.length - inChunks + 0.5) / (inChunks + 0.5));
    hits.forEach((count, i) => {
      const length = 0.25 + (0.75 * chunks[i]!.words.length) / average;
      scores[i]! += (rarity * count * 2.2) / (count + 1.2 * length);
    });
  }
  return scores;
}

type Embed = (text: string) => Promise<Float32Array>;
type Reply =
  | { readonly ready: true }
  | { readonly failed: string }
  | { readonly id: number; readonly vector: Float32Array }
  | { readonly id: number; readonly error: string };

/** The meaning model on its own thread: loaded by the first question, let go after some idle minutes. */
function makeModel(folder: string): Embed {
  let current: { readonly send: Embed; readonly stop: (why: Error) => void } | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const start = () => {
    const worker = new NodeWorkerThreads.Worker(rawAsset("ghost/notesModel.raw.cjs"), {
      eval: true,
      workerData: { folder, baseUrl: import.meta.url },
    });
    const pending = new Map<number, ReturnType<typeof Promise.withResolvers<Float32Array>>>();
    const ready = Promise.withResolvers<void>();
    ready.promise.catch(() => undefined);
    let nextId = 0;
    const stop = (why: Error) => {
      if (current?.stop === stop) current = null;
      ready.reject(why);
      for (const request of pending.values()) request.reject(why);
      pending.clear();
      void worker.terminate();
    };
    worker.on("error", stop);
    worker.on("exit", () => stop(new Error("The notes model stopped.")));
    worker.on("message", (reply: Reply) => {
      if ("ready" in reply) return ready.resolve();
      if ("failed" in reply) return stop(new Error(reply.failed));
      const request = pending.get(reply.id);
      pending.delete(reply.id);
      if ("vector" in reply) request?.resolve(reply.vector);
      else request?.reject(new Error(reply.error));
    });
    // After the listeners: subscribing to messages refs the worker again.
    worker.unref();
    const send: Embed = async (text) => {
      await ready.promise;
      const id = nextId++;
      const request = Promise.withResolvers<Float32Array>();
      pending.set(id, request);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread has no origin.
      worker.postMessage({ id, text });
      return request.promise;
    };
    return { send, stop };
  };

  return (text) => {
    current ??= start();
    const { send, stop } = current;
    clearTimeout(idle);
    idle = setTimeout(() => stop(new Error("The notes model was idle.")), IDLE_MS);
    idle.unref();
    return send(text);
  };
}

const sharedModel = makeModel(ghostHelper("notes-model"));

/** Vectors by chunk text, kept in one file so a restart does not read every note again. */
function makeVectors(file: string, embed: Embed) {
  let known: Map<string, Float32Array> | null = null;
  let filling: Promise<void> | null = null;

  const load = async () => {
    if (known) return known;
    const stored = await NodeFSP.readFile(file, "utf8").then(
      (text) => JSON.parse(text) as Record<string, string>,
      () => ({}),
    );
    return (known ??= new Map(
      Object.entries(stored).map(([hash, value]) => {
        const bytes = Uint8Array.from(Buffer.from(value, "base64"));
        return [hash, new Float32Array(bytes.buffer)] as const;
      }),
    ));
  };
  const save = async (vectors: ReadonlyMap<string, Float32Array>) => {
    const stored = Object.fromEntries(
      Array.from(vectors, ([hash, { buffer }]) => [hash, Buffer.from(buffer).toString("base64")]),
    );
    await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
    await NodeFSP.writeFile(`${file}.new`, JSON.stringify(stored));
    await NodeFSP.rename(`${file}.new`, file);
  };

  return {
    load,
    /** Reads the notes the model has not seen yet and forgets those that are gone. */
    fill: (chunks: ReadonlyArray<Chunk>) =>
      (filling ??= (async () => {
        const vectors = await load();
        const wanted = new Set(chunks.map(({ hash }) => hash));
        const missing = chunks.filter(({ hash }) => !vectors.has(hash));
        const gone = [...vectors.keys()].filter((hash) => !wanted.has(hash));
        if (missing.length === 0 && gone.length === 0) return;
        for (const hash of gone) vectors.delete(hash);
        try {
          for (const [index, { hash, passage }] of missing.entries()) {
            vectors.set(hash, await embed(passage));
            if (index % SAVE_EVERY === SAVE_EVERY - 1) await save(vectors);
          }
        } finally {
          await save(vectors);
        }
      })().finally(() => {
        filling = null;
      })),
  };
}

const best = (scores: ReadonlyArray<number>) =>
  scores
    .map((score, index) => ({ score, index }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, CANDIDATES);

/**
 * Finds passages by meaning and by keyword, in any language, and merges both lists by rank.
 * Without the model, or while it is still reading new notes, the keywords answer alone.
 */
export function makeNotesSearch(
  root: string,
  vault: Pick<ReturnType<typeof makeVaultIndex>, "texts">,
  vectorFile: string,
  embed: Embed = sharedModel,
) {
  const vectors = makeVectors(vectorFile, embed);
  let read = new Map<string, { readonly text: string; readonly chunks: Chunk[] }>();

  return async (query: string, limit: number): Promise<GhostNotesHit[]> => {
    const notes = (await vault.texts()).filter(({ ref }) => !NOT_NOTES.has(ref.path));
    read = new Map(
      notes.map(({ ref, text }) => {
        const before = read.get(ref.path);
        return [
          ref.path,
          before?.text === text ? before : { text, chunks: chunkNote(ref.title, text) },
        ];
      }),
    );
    const entries = notes.flatMap(({ ref }) =>
      read.get(ref.path)!.chunks.map((chunk) => ({ ref, chunk })),
    );
    const chunks = entries.map(({ chunk }) => chunk);

    let question: Float32Array | null = null;
    const meaning = Promise.allSettled([
      embed(`query: ${query.trim()}`).then((vector) => (question = vector)),
      vectors.fill(chunks),
    ]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      meaning,
      new Promise((resolve) => (timer = setTimeout(resolve, WAIT_FOR_VECTORS_MS))),
    ]).finally(() => clearTimeout(timer));

    const known = await vectors.load();
    const closeness = (vector: Float32Array | undefined) =>
      question && vector ? question.reduce((sum, value, i) => sum + value * vector[i]!, 0) : 0;
    const merged = new Map<number, number>();
    for (const list of [
      best(keywordScores(query, chunks)),
      best(chunks.map(({ hash }) => closeness(known.get(hash)))),
    ])
      for (const [rank, { index }] of list.entries())
        merged.set(index, (merged.get(index) ?? 0) + 1 / (60 + rank + 1));

    const perNote = new Map<string, number>();
    return [...merged]
      .toSorted((a, b) => b[1] - a[1])
      .flatMap(([index]) => {
        const { ref, chunk } = entries[index]!;
        const already = perNote.get(ref.path) ?? 0;
        perNote.set(ref.path, already + 1);
        if (already >= PER_NOTE) return [];
        return {
          path: NodePath.join(root, ref.path),
          heading: chunk.heading,
          line: chunk.line,
          modifiedAt: ref.modifiedAt,
          text: chunk.text,
        };
      })
      .slice(0, limit);
  };
}
