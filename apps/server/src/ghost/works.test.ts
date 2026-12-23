// oxlint-disable effecttsgo/node-builtin-import -- fixtures on disk
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

import { makeWorks, pathsInText, type WorkRow } from "./works.ts";

const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ghost-works-"));
afterAll(() => NodeFS.rmSync(temp, { recursive: true, force: true }));

const file = (relative: string) => NodePath.join(temp, relative);
let age = 0;
const write = (relative: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file(relative)), { recursive: true });
  NodeFS.writeFileSync(file(relative), "x");
  // Every file is a minute older than the one before it.
  const seconds = 1_700_000_000 - age++ * 60;
  NodeFS.utimesSync(file(relative), seconds, seconds);
};

const root = file("project");
const row = (value: string, more: Partial<WorkRow> = {}): WorkRow => ({
  source: "changed",
  threadId: "first",
  threadTitle: "First chat",
  root,
  value,
  ...more,
});
const names = (works: ReadonlyArray<{ name: string }>) => works.map((work) => work.name);

describe("works", () => {
  it("finds the files an answer names", () => {
    const text = [
      "The deck is [here](/Users/k/My%20Decks/Pitch%20v2.pdf), the page [there](<out/a b.html>).",
      "Also `~/Desktop/Plan final.docx` and /Users/k/cover.png.",
      "Not [a site](https://example.com/x.pdf), `notes.md`, `cover.png` or /Users/k/run.py.",
    ].join("\n");
    expect(pathsInText(text)).toEqual([
      "/Users/k/My Decks/Pitch v2.pdf",
      "out/a b.html",
      "~/Desktop/Plan final.docx",
      "/Users/k/cover.png",
    ]);
    expect(
      pathsInText(
        "`C:\\Users\\k\\Plan.pdf`, [Cover](file:///C:/Users/k/cover.png), [Web](https://a.b/c.png)",
      ),
    ).toEqual(["C:/Users/k/cover.png", "C:\\Users\\k\\Plan.pdf"]);
  });

  it("lists finished files once, newest first, under the chat that named them first", async () => {
    for (const name of ["deck.pdf", "src/logo.png", "node_modules/a.png", ".cache/b.png", "run.py"])
      write(`project/${name}`);
    write("project/home/Plan.docx");
    const works = makeWorks([], file("project/home"));
    const list = await works.list([
      row("deck.pdf"),
      row("src/logo.png"),
      row("node_modules/a.png"),
      row(".cache/b.png"),
      row("run.py"),
      row("gone.pdf"),
      row("Done: `~/Plan.docx`", { source: "text" }),
      row(file("project/deck.pdf"), { threadId: "second" }),
    ]);
    expect(names(list)).toEqual(["deck.pdf", "Plan.docx"]);
    expect(list[0]).toMatchObject({ kind: "pdf", threadId: "first", threadTitle: "First chat" });

    // Shown on purpose, so a file among the sources counts as well; hidden ones never do.
    const shown = await works.list([
      row("src/logo.png"),
      row("src/logo.png", { source: "shown" }),
      row(".cache/b.png", { source: "shown" }),
    ]);
    expect(names(shown)).toEqual(["logo.png"]);
  });

  it("keeps secret folders out, also behind a link", async () => {
    write("Locked/s.pdf");
    NodeFS.symlinkSync(file("Locked/s.pdf"), file("project/link.pdf"));
    NodeFS.symlinkSync(file("Locked"), file("project/folder"));
    const list = await makeWorks([file("Locked")]).list(
      [file("Locked/s.pdf"), "link.pdf", "folder/s.pdf", "../Locked/s.pdf"].map((path) =>
        row(path, { source: "shown" }),
      ),
    );
    expect(list).toEqual([]);
  });

  it("finds a listed work again only while its file is the one that was listed", async () => {
    write("project/poster.png");
    write("Locked/other.png");
    const works = makeWorks([file("Locked")]);
    const [poster] = await works.list([row("poster.png")]);
    expect(await works.find(poster!.id)).toEqual(poster);
    expect(await works.find(file("project/poster.png"))).toBeNull();
    NodeFS.rmSync(file("project/poster.png"));
    NodeFS.symlinkSync(file("Locked/other.png"), file("project/poster.png"));
    expect(await works.find(poster!.id)).toBeNull();
  });
});
