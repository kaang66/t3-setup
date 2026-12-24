import { expect, it } from "vite-plus/test";

import {
  meetingLines,
  PieceCutter,
  pickText,
  quietestCut,
  SampleQueue,
  sharedWords,
  VOICE_SAMPLE_RATE as RATE,
} from "./recording.logic.ts";

const tone = (seconds: number, level = 0.5) => new Float32Array(seconds * RATE).fill(level);

it("cuts at the pause and over all channels", () => {
  const microphone = tone(28);
  microphone.fill(0, 17 * RATE, 18 * RATE);
  microphone.fill(0, 22 * RATE, 23 * RATE);
  const others = tone(28, 0);
  others.fill(0.5, 17 * RATE, 18 * RATE);
  expect(quietestCut([microphone]) / RATE).toBeCloseTo(17.5, 0);
  expect(quietestCut([microphone, others]) / RATE).toBeCloseTo(22.5, 0);
});

it("loses no sample between pieces", () => {
  const cutter = new PieceCutter();
  let expected = 0;
  let next = 0;
  const check = (samples: Float32Array) => {
    for (const sample of samples) if (sample !== next++) throw new Error(`Gap at ${next}`);
  };
  let pieces = 0;
  for (let block = 0; block < 300; block++) {
    const samples = Float32Array.from({ length: 4096 }, () => expected++);
    const piece = cutter.push([samples]);
    if (!piece) continue;
    pieces++;
    expect(piece[0]!.length).toBeLessThanOrEqual(28 * RATE);
    check(piece[0]!);
  }
  check(cutter.pending()[0]!);
  expect(pieces).toBeGreaterThan(2);
  expect(next).toBe(expected);
});

it("ignores stutters when it compares words", () => {
  expect(sharedWords("ich ich ich weiß nicht", "Ich weiß nicht.")).toBe(1);
  expect(sharedWords("nein nein ja", "nein")).toBe(0.5);
});

it("keeps the model's spelling when both heard the same", () => {
  const model = "Du kannst viele Worktrees öffnen und alles kostenlos machen.";
  const apple = "du kannst viele Workdres öffnen und alles kostenlos machen";
  expect(pickText({ model, apple: [apple, "do can feel a work"] })).toBe(model);
  const calm = "Nimm von den Skills und von den Tasks, was wir gebrauchen könnten.";
  const stutter =
    "Nimm von dem von dem von den Skills und den von den Tasks was du was wir gebrauchen könnten";
  expect(pickText({ model: calm, apple: [stutter] })).toBe(calm);
});

it("keeps the model's text in a language Apple cannot hear", () => {
  const model = "Yarın sabah saat dokuzda toplantımız var.";
  const apple = [
    null,
    "Jahren sabbat dokus da top lantern ist war",
    "Yarn sabah sat dokuz the top",
  ];
  expect(pickText({ model, apple })).toBe(model);
  expect(pickText({ model, apple: [null, "", ""] })).toBe("");
});

it("takes Apple's text when the model invents an outro or swallows sentences", () => {
  const apple =
    "Ich gehe gleich los und komme für drei Stunden nicht wieder also teste jetzt bitte alles";
  expect(
    pickText({
      model: "Wenn ja, dann lasst mir einen Daumen nach oben da. Bis zum nächsten Mal.",
      apple: [apple],
    }),
  ).toBe(apple);
  expect(pickText({ model: "Ich gehe gleich los.", apple: [apple] })).toBe(apple);
  // Mostly right, with the last sentence replaced.
  const long = `Ich könnte dir maximal keinen Zugriff auf mein Handy geben. Du musst alles alleine machen. ${apple}`;
  expect(
    pickText({
      model:
        "Ich könnte dir maximal keinen Zugriff auf mein Handy geben. Du musst alles alleine machen. Wird das Video gefallen? Wenn ja, dann lasst mir einen Daumen nach oben da. Bis zum nächsten Mal.",
      apple: [long],
    }),
  ).toBe(long);
});

it("writes nothing when nobody spoke, and falls back when a recognizer is missing", () => {
  expect(pickText({ model: "Untertitel der Amara.org-Community", apple: ["", ""] })).toBe("");
  expect(pickText({ model: null, apple: ["Hallo", "Hello"] })).toBe("Hallo");
  expect(pickText({ model: "Hallo", apple: [null, null] })).toBe("Hallo");
  expect(pickText({ model: null, apple: [null, null] })).toBeNull();
});

it("keeps system audio in step with the microphone, also across split samples", () => {
  const queue = new SampleQueue();
  expect([...queue.read(2)]).toEqual([0, 0]);
  expect(queue.heard).toBe(false);
  const bytes = Buffer.from(Int16Array.of(0x4000, -0x4000, 0x2000).buffer);
  queue.push(bytes.subarray(0, 3));
  queue.push(bytes.subarray(3));
  expect([...queue.read(2)]).toEqual([0.5, -0.5]);
  expect([...queue.read(2)]).toEqual([0, 0.25]);
  expect(queue.heard).toBe(true);
});

it("names the speakers and drops the echo of the loudspeaker", () => {
  const others = { label: "Andere", text: "Wir liefern die Ständer im März." };
  expect(meetingLines("14:30", { label: "Ich", text: "Passt, danke dir." }, others)).toBe(
    "**14:30 Andere:** Wir liefern die Ständer im März.\n\n**14:30 Ich:** Passt, danke dir.\n\n",
  );
  expect(
    meetingLines("14:30", { label: "Ich", text: "wir liefern die Stände im März" }, others),
  ).toBe("**14:30 Andere:** Wir liefern die Ständer im März.\n\n");
});
