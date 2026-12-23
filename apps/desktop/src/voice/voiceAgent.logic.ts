/** Pure parts of the voice agent, kept apart from Electron so they can be tested. */

export type VoiceLanguage = "de-DE" | "en-US";

export const VOICE_LANGUAGES: ReadonlyArray<{
  readonly locale: VoiceLanguage;
  readonly label: string;
}> = [
  { locale: "de-DE", label: "Deutsch" },
  { locale: "en-US", label: "English" },
];

export function defaultVoiceLanguage(preferred: ReadonlyArray<string>): VoiceLanguage {
  const first = preferred.find((locale) => /^(de|en)\b/i.test(locale)) ?? "";
  return /^en\b/i.test(first) ? "en-US" : "de-DE";
}

export interface VoiceTaskOutcome {
  readonly threadId: string | null;
  readonly status: "completed" | "waiting" | "failed";
  readonly report: string;
}

/** `t3 thread start --wait --json` prints one JSON object, even when the run fails. */
export function parseThreadStartOutput(stdout: string, exitCode: number | null): VoiceTaskOutcome {
  const line = stdout
    .trim()
    .split("\n")
    .findLast((candidate) => candidate.trimStart().startsWith("{"));
  let parsed: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(line ?? "");
    if (value !== null && typeof value === "object") parsed = value as Record<string, unknown>;
  } catch {}
  const text = (key: string) => (typeof parsed[key] === "string" ? (parsed[key] as string) : "");
  const threadId = text("threadId") || null;
  const status =
    parsed.status === "completed" && exitCode === 0
      ? "completed"
      : parsed.status === "waiting" || exitCode === 2
        ? "waiting"
        : "failed";
  return { threadId, status, report: text("reply") || text("error") };
}

/** The first paragraphs of the agent's reply, short enough for the floating panel. */
export function shortReport(reply: string, maxChars = 600): string {
  const text = reply
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^\|.*\|\s*$/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*|__/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
  return `${(end > maxChars / 2 ? cut.slice(0, end + 1) : cut).trimEnd()} …`;
}

export function cleanTranscript(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** `t3 thread start` names no project for the folder, which `t3 project add` fixes. */
export function isProjectMissing(stderr: string): boolean {
  return stderr.includes("No T3 Code project matches");
}
