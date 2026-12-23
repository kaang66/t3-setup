import { toLocalIso } from "./dashboardParsers.ts";

/** Names the iPhone shortcut may use, in English and German. */
const FIELDS = {
  steps: { names: ["steps", "schritte"], min: 0, max: 200_000 },
  sleepMinutes: { names: ["sleepminutes", "sleep", "schlaf"], min: 0, max: 1440 },
  restingHeartRate: { names: ["restingheartrate", "ruhepuls"], min: 20, max: 250 },
  activeEnergyKcal: { names: ["activeenergykcal", "activeenergy"], min: 0, max: 20_000 },
} as const;
type Field = keyof typeof FIELDS;

/** "8.123" and "8,123" are 8123, "58,5" is 58.5: Shortcuts writes numbers in the phone's own style. */
function parseNumber(text: string): { value: number; unit: string } | null {
  const m = /^(-?\d[\d.,]*)\s*(.*)$/s.exec(text.trim());
  if (!m) return null;
  let digits = m[1]!.replace(/[.,]+$/, "");
  const dot = digits.lastIndexOf(".");
  const comma = digits.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    digits = dot > comma ? digits.replace(/,/g, "") : digits.replace(/\./g, "").replace(",", ".");
  } else if (dot >= 0 || comma >= 0) {
    const parts = digits.split(dot >= 0 ? "." : ",");
    const thousands = parts.length > 2 || (parts[1]!.length === 3 && parts[0] !== "0");
    digits = parts.join(thousands ? "" : ".");
  }
  return { value: Number(digits), unit: m[2]!.trim().toLowerCase() };
}

const DURATION = /(\d[\d.,]*)\s*(h|hrs?|hours?|std|stunden?|min(?:utes?|uten?)?|s|secs?|sek)\b/gi;

function readValue(raw: unknown, field: Field): number | null {
  if (raw === null || raw === undefined || raw === "" || raw === "null") return null;
  let value: number | undefined;
  if (typeof raw === "number") value = raw;
  else {
    const parts = field === "sleepMinutes" ? [...String(raw).matchAll(DURATION)] : [];
    if (parts.length > 0) {
      value = parts.reduce((sum, [, amount, unit]) => {
        const n = parseNumber(amount!)?.value ?? 0;
        return sum + (/^(h|std|stunde)/i.test(unit!) ? n * 60 : /^min/i.test(unit!) ? n : n / 60);
      }, 0);
    } else {
      const parsed = parseNumber(String(raw));
      if (!parsed) return null;
      value = parsed.unit.startsWith("kj") ? parsed.value / 4.184 : parsed.value;
    }
  }
  // shortcut: sleep above a day's minutes is taken as seconds, since Shortcuts can drop the unit.
  if (field === "sleepMinutes" && value > FIELDS.sleepMinutes.max) value /= 60;
  value = Math.round(value);
  return value >= FIELDS[field].min && value <= FIELDS[field].max ? value : null;
}

function readDay(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0];
  if (iso) return iso;
  const german = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\b/.exec(text);
  return german
    ? `${german[3]}-${german[2]!.padStart(2, "0")}-${german[1]!.padStart(2, "0")}`
    : null;
}

/** What the iPhone shortcut wrote, in the exact form `parseHealth` reads. Throws on broken JSON. */
export function normalizeHealth(text: string, now: Date) {
  // An empty Shortcuts variable leaves `"steps": ,` behind.
  const json: unknown = JSON.parse(
    text.replace(/^\uFEFF/, "").replace(/:\s*(?=[,}\]])/g, ": null"),
  );
  const root = (Array.isArray(json) ? { days: json } : json) as {
    days?: unknown;
    exportedAt?: unknown;
  } | null;
  const days = (Array.isArray(root?.days) ? root.days : []).flatMap((entry: unknown) => {
    const row = Object.fromEntries(
      Object.entries((entry ?? {}) as Record<string, unknown>).map(([key, value]) => [
        key.toLowerCase().replace(/[\s_-]/g, ""),
        value,
      ]),
    );
    const day = readDay(row.day ?? row.date ?? row.tag ?? row.datum);
    if (!day) return [];
    const value = (field: Field) =>
      readValue(
        FIELDS[field].names.map((name) => row[name]).find((v) => v != null),
        field,
      );
    return [
      {
        day,
        steps: value("steps"),
        sleepMinutes: value("sleepMinutes"),
        restingHeartRate: value("restingHeartRate"),
        activeEnergyKcal: value("activeEnergyKcal"),
      },
    ];
  });
  const at = String(root?.exportedAt ?? "");
  const exportedAt =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at) && !Number.isNaN(Date.parse(at))
      ? at
      : toLocalIso(now);
  return { exportedAt, days: days.slice(-30) };
}
