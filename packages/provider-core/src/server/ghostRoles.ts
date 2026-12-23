import {
  isDelegatedAppThread,
  type GhostModus,
  GHOST_ORCHESTRATOR_PROJECT,
  type GhostSettings,
  type ProviderDriverKind,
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

/** Tells the running AI its role and, when it leads the active mode, whom to delegate to. */
export function buildGhostRoles(input: {
  readonly settings: GhostSettings;
  readonly driver: ProviderDriverKind;
  readonly appThread: Parameters<typeof isDelegatedAppThread>[0];
}): string {
  const { settings, driver } = input;
  const name = (id: string) => AI_NAMES[id] ?? instructionLabel(id, 64);
  const memory = settings.features.memory ? [MEMORY_LINE] : [];
  const text = (value: string) => instructionLabel(value, TEXT_MAX_LENGTH);
  const ownRole = text(settings.rollen[driver] ?? "");
  const ownLine = ownRole ? [`Your role: ${ownRole}`] : [];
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
    `Do the work yourself by default${settings.modus === "claude" ? ": you have the user's rules, skills, memory and tools, the others do not" : ""}. Hand a task to another AI with \`delegate_task\` only when the user asks or it needs that AI's special strength from its role; first check \`orchestrator_capabilities\`. Never hand off design, writing in the user's voice or anything that needs this conversation's context. Check every result before you pass it on.`,
    "Never send passwords or other secrets to another AI.",
    ...memory,
  ];
  const tone = settings.modus === "grok" ? text(settings.tonGrok) : "";
  let budget = INSTRUCTION_BLOCK_MAX_BYTES - byteLength(block([...head, ...tail]));
  const edited = [
    ...ownLine,
    ...(tone ? [`Your tone towards the user: ${tone}`] : []),
    ...Object.entries(settings.rollen).flatMap(([id, value]) => {
      const role = id === driver ? "" : text(value);
      return role ? [`- ${name(id)} (driver \`${instructionLabel(id, 64)}\`): ${role}`] : [];
    }),
  ].filter((line) => (budget -= byteLength(line) + 1) >= 0);
  return block([...head, ...edited, ...tail]);
}
