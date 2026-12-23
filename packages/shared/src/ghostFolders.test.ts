import { assert, it } from "@effect/vitest";

import { nameCatalog } from "./ghost.ts";
import {
  cleanFolderName,
  folderPrompt,
  ghostPictureKey,
  isGhostDoneCodeword,
  pickFolder,
} from "./ghostFolders.ts";

const newFolder = (answer: string) => {
  const picked = pickFolder(answer, []);
  if (picked === null || "existing" in picked) throw new Error("expected a new folder");
  return picked;
};

it("treats only a lone 'fertig' as the codeword", () => {
  for (const text of ["fertig", "Fertig", " fertig ", "FERTIG!", "fertig."]) {
    assert.isTrue(isGhostDoneCodeword(text), text);
  }
  for (const text of ["fertig machen", "nicht fertig", "bist du fertig?", "", "fertigstellen"]) {
    assert.isFalse(isGhostDoneCodeword(text), text);
  }
});

it("cleans the model's folder answer", () => {
  assert.strictEqual(cleanFolderName('"Study".'), "Study");
  assert.strictEqual(cleanFolderName("\n  Ordner: Kunden\nweil es um Kunden geht"), "Kunden");
  assert.strictEqual(cleanFolderName("   "), "");
});

it("reuses an existing folder regardless of case and rejects what is not a name", () => {
  const study = { id: "a", name: "Study" };
  const existing = [study];
  assert.deepStrictEqual(pickFolder("study", existing), { existing: study });
  assert.deepStrictEqual(pickFolder("study | sport", existing), { existing: study });
  assert.deepStrictEqual(pickFolder("Maths for school.\n\nStudy | time\n", existing), {
    existing: study,
  });
  assert.isNull(pickFolder("", existing));
  assert.isNull(pickFolder("Ghost? No. Shop? No. So a new one", existing));
  assert.isNull(
    pickFolder("The chat is about a bicycle in the basement, so I would say", existing),
  );
});

it("gives a new project its picture, its own logo, or the star", () => {
  const picture = (answer: string) => {
    const { name, icon } = newFolder(answer);
    return [name, ghostPictureKey(icon.name)];
  };
  assert.deepStrictEqual(picture("Songs | music"), ["Songs", "music"]);
  assert.deepStrictEqual(picture('"Lisbon" | Travel.'), ["Lisbon", "travel"]);
  assert.deepStrictEqual(picture("Study | star"), ["Study", "study"]);
  assert.deepStrictEqual(picture("Garten"), ["Garten", "star"]);
  assert.deepStrictEqual(picture("Garten | baum"), ["Garten", "star"]);
  assert.isNull(ghostPictureKey("rocket"));
});

it("adds the user's note only when there is one", () => {
  const input = { title: "t", firstMessage: "m", folders: ["Shop"] };
  assert.include(folderPrompt({ ...input, rules: "Shop: orders" }), "Shop: orders");
  assert.notInclude(folderPrompt({ ...input, rules: " \n" }), "The user's list");
});

it("puts a name with quotes into a catalog", () => {
  assert.deepStrictEqual(nameCatalog({ a: ["Quit T3 Code", { i: 1 }] }, 'Mo"ka $&'), {
    a: ['Quit Mo"ka $&', { i: 1 }],
  });
});
