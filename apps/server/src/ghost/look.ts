// oxlint-disable effecttsgo/node-builtin-import -- reads one small folder; GhostSetup wraps it once
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { GHOST_LOOK_IMAGES } from "@t3tools/contracts";

const TEXT_MAX_BYTES = 64 * 1024;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const EXTRA_IMAGES_MAX = 12;
const HEX = /^#[0-9a-f]{6}$/i;

const COLORS = [
  "background",
  "surface",
  "sidebar",
  "text",
  "quietText",
  "accent",
  "accentText",
  "message",
] as const;

/** Further keys of look.json: the property each one sets and the form its value must have. */
const PLACES = {
  stagePosition: ["--look-stage-at", /^\d{1,3}% \d{1,3}%$/],
  stagePositionSmall: ["--look-stage-at-small", /^\d{1,3}% \d{1,3}%$/],
  reportRatio: ["--look-report-ratio", /^\d{1,4} \/ \d{1,4}$/],
  reportWidth: ["--look-report-width", /^\d{1,2}(\.\d{1,2})?rem$/],
} as const;

function light(hex: string): number {
  const channel = (from: number) => {
    const value = Number.parseInt(hex.slice(from, from + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [low, high] = [light(a), light(b)].toSorted((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Turns look.json into custom properties and says what it left out. */
export function lookTokens(text: string): {
  readonly name: string;
  readonly tokens: Record<string, string>;
  readonly problems: ReadonlyArray<string>;
} {
  const problems: string[] = [];
  const tokens: Record<string, string> = {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    return { name: "", tokens, problems: [`look.json is no valid JSON: ${String(cause)}`] };
  }
  const look = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const colors = (
    typeof look.colors === "object" && look.colors !== null ? look.colors : {}
  ) as Record<string, unknown>;
  const valid: Partial<Record<(typeof COLORS)[number], string>> = {};
  for (const key of COLORS) {
    const value = colors[key];
    if (typeof value === "string" && HEX.test(value)) {
      valid[key] = value;
      tokens[`--own-${key}`] = value;
    } else problems.push(`colors.${key} must be a color like #1a2b3c`);
  }
  for (const [text, ground, least] of [
    ["text", "background", 7],
    ["text", "surface", 7],
    ["text", "message", 7],
    ["text", "sidebar", 7],
    ["quietText", "background", 4.5],
    ["quietText", "sidebar", 4.5],
    ["accent", "background", 4.5],
    ["accentText", "accent", 4.5],
  ] as const) {
    const [a, b] = [valid[text], valid[ground]];
    if (a === undefined || b === undefined) continue;
    const reached = contrast(a, b);
    if (reached < least) {
      problems.push(
        `colors.${text} on colors.${ground} has a contrast of ${reached.toFixed(1)}, it needs ${least}`,
      );
    }
  }
  for (const [key, [property, form]] of Object.entries(PLACES)) {
    const value = look[key];
    if (value === undefined) continue;
    if (typeof value === "string" && form.test(value)) tokens[property] = value;
    else problems.push(`${key} has the wrong form`);
  }
  return { name: typeof look.name === "string" ? look.name.slice(0, 60) : "", tokens, problems };
}

/** The look's extra rules are nested into its own selector, so they must not close it. */
export function checkLookCss(css: string): string | null {
  if (/@import|@charset/i.test(css)) return "look.css: @import is not possible";
  if (/url\(/i.test(css))
    return "look.css: use var(--look-extra-NAME) for extra-NAME.png, not url()";
  if (/<\/style/i.test(css)) return "look.css: it must not contain </style";
  const bare = css.replace(/\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, "");
  if (/["']|\/\*/.test(bare)) return "look.css: a quote or comment is not closed";
  let depth = 0;
  for (const char of bare) {
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    if (depth < 0) return "look.css: there is one } too many";
  }
  return depth === 0 ? null : "look.css: a } is missing";
}

export interface LookFiles {
  readonly name: string;
  readonly revision: string;
  readonly tokens: Record<string, string>;
  readonly css: string;
  /** Absolute paths by name. */
  readonly images: Record<string, string>;
  readonly problems: ReadonlyArray<string>;
}

/** Null while there is no look.json. */
export async function readLook(folder: string): Promise<LookFiles | null> {
  const names = await NodeFSP.readdir(folder).catch(() => [] as string[]);
  if (!names.includes("look.json")) return null;
  const known = new Set<string>(GHOST_LOOK_IMAGES);
  const problems: string[] = [];
  const images: Record<string, string> = {};
  const seen: string[] = [];
  let extras = 0;
  for (const file of names.toSorted()) {
    const path = NodePath.join(folder, file);
    const info = await NodeFSP.lstat(path).catch(() => null);
    if (!info?.isFile()) continue;
    const image = /^([a-z0-9-]{1,40})\.(png|jpe?g|webp)$/.exec(file);
    if (file === "look.json" || file === "look.css") {
      if (info.size > TEXT_MAX_BYTES) problems.push(`${file} is larger than 64 KB`);
      seen.push(`${file}:${info.mtimeMs}:${info.size}`);
      continue;
    }
    const name = image?.[1];
    if (name === undefined || !(known.has(name) || name.startsWith("extra-"))) continue;
    if (info.size > IMAGE_MAX_BYTES) problems.push(`${file} is larger than 8 MB`);
    else if (name in images) problems.push(`${file}: there is a second picture called ${name}`);
    else if (!known.has(name) && ++extras > EXTRA_IMAGES_MAX) {
      problems.push(`${file}: only ${EXTRA_IMAGES_MAX} extra pictures are possible`);
    } else {
      images[name] = path;
      seen.push(`${file}:${info.mtimeMs}:${info.size}`);
    }
  }
  const read = (file: string) =>
    NodeFSP.readFile(NodePath.join(folder, file), "utf8").then(
      (text) => (text.length > TEXT_MAX_BYTES ? "" : text),
      () => "",
    );
  const look = lookTokens(await read("look.json"));
  const css = await read("look.css");
  const cssProblem = checkLookCss(css);
  return {
    name: look.name,
    revision: NodeCrypto.createHash("sha256").update(seen.join("\n")).digest("hex").slice(0, 16),
    tokens: look.tokens,
    css: cssProblem === null ? css : "",
    images,
    problems: [...problems, ...look.problems, ...(cssProblem === null ? [] : [cssProblem])],
  };
}
