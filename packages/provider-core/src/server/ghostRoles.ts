import {
  isDelegatedAppThread,
  type GhostModus,
  GHOST_ORCHESTRATOR_PROJECT,
  type GhostSettings,
  type ProviderDriverKind,
  type ServerSettings,
} from "@t3tools/contracts";

import {
  byteLength,
  INSTRUCTION_BLOCK_MAX_BYTES,
  instructionLabel,
} from "./runtimeInstructions.ts";

const BOSS_DRIVER = {
  claude: "claudeAgent",
  grok: "cursor",
  chatgpt: "codex",
  gemini: "antigravity",
} satisfies Record<GhostModus, string>;
const AI_NAMES: Readonly<Record<string, string>> = {
  claudeAgent: "Claude",
  codex: "ChatGPT",
  antigravity: "Gemini",
  cursor: "Grok",
};
const TEXT_MAX_LENGTH = 300;

/** The setup creates this folder; its AGENTS.md carries the rules and says how memory is kept. */
const MEMORY_LINE = `For questions about the user, their projects or past decisions, read ${GHOST_ORCHESTRATOR_PROJECT}/Memory/MEMORY.md first, then only the note it points to.`;

const CLAUDE_LEAD = [
  "You are the orchestrator: a better result for fewer tokens and a small main chat, not more agents.",
  "- Do it yourself when it is small, needs this conversation, is design or is writing in the user's voice: you have the user's rules, skills, memory and tools, the others do not.",
  "- Bigger work, and work that would pull long files, logs or searches into this chat: split it into independent parts for as few helpers as cover them, usually 1 to 4, in parallel, never two on the same files.",
  "- Give each the cheapest model that can do it, and set the effort: Haiku low only for lookups and sorting; Sonnet medium as the normal worker, high for tricky code; Opus only for the hardest part.",
  "- Claude helpers you wait for: native `Agent` with `model` and `effort`, all in one message so they run at the same time; it starts a third smaller than a `delegate_task` chat. `delegate_task` is for long parts that run while you keep working, and for another AI whose role above fits better.",
  "- Brief each with goal, files, limits and how to prove it is done. Ask for under 200 words back and long output in a file.",
  "- Check every result yourself, fix small things yourself, and give the user only the outcome, not the helpers' reports.",
];

/** Tells the running AI its role and, when it leads the active mode, whom to delegate to. */
export function buildGhostRoles(input: {
  readonly settings: GhostSettings;
  readonly driver: ProviderDriverKind;
  readonly appThread: Parameters<typeof isDelegatedAppThread>[0];
  readonly providerInstances: ServerSettings["providerInstances"];
}): string {
  const { settings, driver } = input;
  const name = (id: string) => AI_NAMES[id] ?? instructionLabel(id, 64);
  const memory = settings.features.memory ? [MEMORY_LINE] : [];
  const text = (value: string) => instructionLabel(value, TEXT_MAX_LENGTH);
  const ownRole = text(settings.rollen[driver] ?? "");
  const ownLine = ownRole ? [`Your role: ${ownRole}`] : [];
  /** An AI the user switched off cannot take work, so the boss does not hear of it. */
  const isOff = (id: string) => {
    const own = Object.values(input.providerInstances).filter(({ driver }) => driver === id);
    return own.length > 0 && own.every(({ enabled }) => enabled === false);
  };
  const block = (lines: ReadonlyArray<string>) =>
    ["<ghost_roles>", ...lines, "</ghost_roles>"].join("\n");

  if (isDelegatedAppThread(input.appThread)) {
    return block([
      `You are ${name(driver)}, and another agent handed you this task.`,
      ...ownLine,
      "Return a short result. Do not delegate any of it further.",
      ...memory,
    ]);
  }
  if (driver !== BOSS_DRIVER[settings.modus]) {
    if (!ownRole) return "";
    return block([
      `You are ${name(driver)}, one of several AIs the user works with.`,
      ...ownLine,
      "Work alone. Involve another AI only when the user asks.",
      ...memory,
    ]);
  }

  const head = [`You are ${name(driver)} and lead the user's AIs in this thread.`];
  const tail = [
    ...(settings.modus === "claude"
      ? CLAUDE_LEAD
      : [
          "Do the work yourself by default. Hand a task to another AI with `delegate_task` only when the user asks or it needs that AI's special strength from its role; first check `orchestrator_capabilities`. Never hand off design, writing in the user's voice or anything that needs this conversation's context. Check every result before you pass it on.",
        ]),
    "Never send passwords or other secrets to another AI.",
    ...memory,
  ];
  const tone = settings.modus === "grok" ? text(settings.tonGrok) : "";
  let budget = INSTRUCTION_BLOCK_MAX_BYTES - byteLength(block([...head, ...tail]));
  const edited = [
    ...ownLine,
    ...(tone ? [`Your tone towards the user: ${tone}`] : []),
    ...Object.entries(settings.rollen).flatMap(([id, value]) => {
      const role = id === driver || isOff(id) ? "" : text(value);
      return role ? [`- ${name(id)} (driver \`${instructionLabel(id, 64)}\`): ${role}`] : [];
    }),
  ].filter((line) => (budget -= byteLength(line) + 1) >= 0);
  return block([...head, ...edited, ...tail]);
}
