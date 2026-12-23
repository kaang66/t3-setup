import { describe, expect, it } from "vite-plus/test";

import {
  defaultVoiceLanguage,
  isProjectMissing,
  parseThreadStartOutput,
  shortReport,
} from "./voiceAgent.logic.ts";

describe("parseThreadStartOutput", () => {
  it("reads the reply of a finished run after log lines", () => {
    const stdout = `starting\n${JSON.stringify({ threadId: "t1", runId: "r1", status: "completed", reply: "Done.", error: null })}\n`;
    expect(parseThreadStartOutput(stdout, 0)).toEqual({
      threadId: "t1",
      status: "completed",
      report: "Done.",
    });
  });

  it("keeps the thread of a failed or waiting run and reports nothing parseable as failed", () => {
    const failed = JSON.stringify({ threadId: "t2", status: "failed", reply: null, error: "boom" });
    expect(parseThreadStartOutput(failed, 1)).toEqual({
      threadId: "t2",
      status: "failed",
      report: "boom",
    });
    expect(
      parseThreadStartOutput(JSON.stringify({ threadId: "t3", status: "waiting" }), 2).status,
    ).toBe("waiting");
    expect(parseThreadStartOutput("Error: server not running", 1)).toEqual({
      threadId: null,
      status: "failed",
      report: "",
    });
  });
});

describe("shortReport", () => {
  it("drops code and markdown marks and cuts at a sentence", () => {
    const long = `## Result\n**Fixed** it.\n\`\`\`ts\ncode\n\`\`\`\n${"More words here. ".repeat(60)}`;
    const short = shortReport(long, 200);
    expect(short.startsWith("Result\nFixed it.")).toBe(true);
    expect(short).not.toContain("code");
    expect(shortReport("Ok.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n")).toBe("Ok.");
    expect(short.length).toBeLessThanOrEqual(202);
    expect(short.endsWith(". …")).toBe(true);
  });
});

describe("defaultVoiceLanguage", () => {
  it("follows the first German or English system language", () => {
    expect(defaultVoiceLanguage(["fr-FR", "en-GB", "de-DE"])).toBe("en-US");
    expect(defaultVoiceLanguage(["de-DE"])).toBe("de-DE");
    expect(defaultVoiceLanguage(["tr-TR"])).toBe("de-DE");
  });
});

describe("isProjectMissing", () => {
  it("spots the CLI's missing-project error only", () => {
    expect(
      isProjectMissing(
        "No T3 Code project matches '~/Assistant'. Pass a project id or a path inside a project.\n",
      ),
    ).toBe(true);
    expect(isProjectMissing("No running T3 Code server uses /x.\n")).toBe(false);
  });
});
