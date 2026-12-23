// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- fixtures on disk with a fixed creation date
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  createVaultNote,
  graphLinks,
  makeVaultIndex,
  saveVaultNote,
  textVersion,
} from "./vault.ts";

const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ghost-vault-"));
afterAll(() => NodeFS.rmSync(temp, { recursive: true, force: true }));

const file = (relative: string) => NodePath.join(temp, relative);
const write = (relative: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file(relative)), { recursive: true });
  NodeFS.writeFileSync(file(relative), text);
};

write("vault/A/Alpha.md", "---\ntags: [x]\n---\nAlpha links [[Beta]] and [[B/Gamma|g]].");
write("vault/B/Beta.md", "Beta links [[Alpha#Part]], [[Alpha]] and [[Missing]].");
write("vault/B/Gamma.md", "Gamma links itself [[Gamma]].");
write("vault/C/Beta.md", "A second Beta, deeper names lose.");
write("vault/Win.md", "one\r\ntwo\r\n");
write("vault/.obsidian/app.md", "hidden");
write("outside/x.md", "outside");
write("Locked/s.md", "secret");
NodeFS.symlinkSync(file("outside"), file("vault/escape"));
NodeFS.symlinkSync(file("Locked"), file("vault/locked-link"));
NodeFS.symlinkSync(file("outside/x.md"), file("vault/link-out.md"));
const vault = { root: file("vault"), forbidden: [file("Locked")] };

const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: { reason?: string }) => error.reason,
  );

describe("vault writes", () => {
  it("saves only inside the vault, and never into hidden or secret folders", async () => {
    const save = (path: string) =>
      reason(saveVaultNote(vault, { path, markdown: "x", baseVersion: "" }));
    expect(await save("../outside/x.md")).toBe("outside_vault");
    expect(await save("escape/x.md")).toBe("outside_vault");
    expect(await save("link-out.md")).toBe("outside_vault");
    expect(await save("locked-link/s.md")).toBe("outside_vault");
    expect(await save(".obsidian/app.md")).toBe("hidden");
    expect(await save("A/Nope.md")).toBe("not_found");
    expect(await save("A")).toBe("not_a_note");
    expect(NodeFS.readFileSync(file("outside/x.md"), "utf8")).toBe("outside");
    expect(NodeFS.readFileSync(file("Locked/s.md"), "utf8")).toBe("secret");
  });

  it("refuses a stale version and keeps the file and its line endings otherwise", async () => {
    const index = makeVaultIndex(vault);
    const opened = await index.read("B/Gamma.md");
    expect(opened.version).toBe(textVersion("Gamma links itself [[Gamma]]."));
    write("vault/B/Gamma.md", "Changed in Obsidian.");
    expect(
      await reason(
        saveVaultNote(vault, { path: "B/Gamma.md", markdown: "mine", baseVersion: opened.version }),
      ),
    ).toBe("conflict");
    expect(NodeFS.readFileSync(file("vault/B/Gamma.md"), "utf8")).toBe("Changed in Obsidian.");

    const win = await index.read("Win.md");
    const saved = await saveVaultNote(vault, {
      path: "Win.md",
      markdown: "one\ntwo\nthree\n",
      baseVersion: win.version,
    });
    expect(NodeFS.readFileSync(file("vault/Win.md"), "utf8")).toBe("one\r\ntwo\r\nthree\r\n");
    expect(saved.version).toBe((await index.read("Win.md")).version);
    expect(NodeFS.readdirSync(file("vault")).filter((n) => n.includes(".ghost-"))).toEqual([]);
  });

  it("keeps the creation date and Finder tags, and refuses a note that is not UTF-8", async () => {
    write("vault/Old.md", "old");
    const created = new Date("2020-01-02T03:04:05Z");
    NodeFS.utimesSync(file("vault/Old.md"), created, created);
    NodeFS.writeFileSync(file("vault/Old.md"), "old");
    const before = NodeFS.statSync(file("vault/Old.md")).birthtimeMs;
    const save = (path: string, markdown: string, baseVersion: string) =>
      saveVaultNote(vault, { path, markdown, baseVersion });
    const onMac = before === created.getTime();
    const tag = "com.apple.metadata:_kMDItemUserTags";
    if (onMac)
      NodeChildProcess.execFileSync("/usr/bin/xattr", ["-w", tag, "red", file("vault/Old.md")]);
    await save("Old.md", "ne", textVersion("old"));
    expect(NodeFS.readFileSync(file("vault/Old.md"), "utf8")).toBe("ne");
    if (onMac) {
      expect(
        NodeChildProcess.execFileSync("/usr/bin/xattr", ["-p", tag, file("vault/Old.md")], {
          encoding: "utf8",
        }).trim(),
      ).toBe("red");
    }
    const after = NodeFS.statSync(file("vault/Old.md"));
    // Only macOS lets the setup above move a creation date back.
    if (onMac) expect(after.birthtimeMs).toBe(before);
    expect(after.mtimeMs).toBeGreaterThan(created.getTime());

    const latin1 = Buffer.from("Stra\u00dfe", "latin1");
    NodeFS.writeFileSync(file("vault/Latin.md"), latin1);
    const opened = await makeVaultIndex(vault).read("Latin.md");
    expect(await reason(save("Latin.md", `${opened.markdown}!`, opened.version))).toBe(
      "write_failed",
    );
    expect(NodeFS.readFileSync(file("vault/Latin.md"))).toEqual(latin1);
  });

  it("creates a new empty note and never replaces or escapes", async () => {
    expect(await createVaultNote(vault, { dir: "A", title: "Fresh" })).toEqual({
      path: "A/Fresh.md",
    });
    expect(NodeFS.readFileSync(file("vault/A/Fresh.md"), "utf8")).toBe("");
    const create = (dir: string, title: string) => reason(createVaultNote(vault, { dir, title }));
    expect(await create("A", "Alpha")).toBe("exists");
    expect(await create("", "link-out")).toBe("exists");
    expect(await create("A", "../x")).toBe("invalid_name");
    expect(await create("A", ".hidden")).toBe("invalid_name");
    expect(await create("A", "a:b")).toBe("invalid_name");
    expect(await create("escape", "x")).toBe("outside_vault");
    expect(await create("locked-link", "x")).toBe("outside_vault");
    expect(await create(".obsidian", "x")).toBe("hidden");
    expect(await create("A/Alpha.md", "x")).toBe("not_found");
    expect(NodeFS.readdirSync(file("outside"))).toEqual(["x.md"]);
  });
});

describe("vault graph", () => {
  it("resolves wikilinks by path and by the shortest matching name", () => {
    const notes = ["A/Alpha.md", "B/Beta.md", "B/Gamma.md", "C/D/Beta.md"];
    const text: Record<string, string> = {
      "A/Alpha.md": "[[Beta]] [[B/Gamma|g]] [[c/d/beta]]",
      "B/Beta.md": "[[Alpha#Part]] [[Alpha]] [[Missing]] [[Beta]]",
      "B/Gamma.md": "![[Alpha.md]]",
    };
    expect(graphLinks(notes, (path) => text[path] ?? "")).toEqual([
      [0, 1],
      [0, 2],
      [0, 3],
    ]);
  });

  it("builds the graph from visible notes only", async () => {
    const graph = await makeVaultIndex(vault).graph();
    expect(graph.notes).not.toContain(".obsidian/app.md");
    expect(graph.notes).not.toContain("escape/x.md");
    const alpha = graph.notes.indexOf("A/Alpha.md");
    const beta = graph.notes.indexOf("B/Beta.md");
    expect(graph.links).toContainEqual([alpha, beta]);
  });

  it("finds umlauts in either spelling, links in tables, and one note per ambiguous name", async () => {
    const nfd = "Übersicht".normalize("NFD");
    write(`links/${nfd}.md`, "Ziel");
    write("links/Tabelle.md", "| [[Übersicht\\|hier]] | [[Doppelt]] |");
    write("links/Doppelt.md", "kurz");
    write("links/Tief/Doppelt.md", "lang");
    const index = makeVaultIndex({ root: file("links"), forbidden: [] });
    expect((await index.search("übersicht", 5)).map((n) => n.path)).toHaveLength(2);
    expect((await index.read(`${nfd}.md`)).backlinks).toEqual(["Tabelle.md"]);
    expect((await index.read("Doppelt.md")).backlinks).toEqual(["Tabelle.md"]);
    expect((await index.read("Tief/Doppelt.md")).backlinks).toEqual([]);
  });

  it("keeps the other notes when one folder or note is unreadable, and retries it", async () => {
    write("locked/Offen.md", "pizza");
    write("locked/Zu.md", "pizza");
    write("locked/Ordner/Weg.md", "pizza");
    NodeFS.chmodSync(file("locked/Zu.md"), 0);
    NodeFS.chmodSync(file("locked/Ordner"), 0);
    const index = makeVaultIndex({ root: file("locked"), forbidden: [] });
    const found = async () => (await index.search("pizza", 5)).map((n) => n.path).toSorted();
    try {
      expect(await found()).toEqual(["Offen.md"]);
    } finally {
      NodeFS.chmodSync(file("locked/Zu.md"), 0o644);
      NodeFS.chmodSync(file("locked/Ordner"), 0o755);
    }
    expect(await found()).toEqual(["Offen.md", "Ordner/Weg.md", "Zu.md"]);
  });
});
