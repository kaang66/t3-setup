import * as Schema from "effect/Schema";
import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const GHOST_VAULT_SEARCH_LIMIT_MAX = 50;
const GHOST_DASHBOARD_TODO_TITLE_MAX_LENGTH = 500;
const VAULT_PATH_MAX_LENGTH = 1024;

const YmdDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

export const GhostMorningReport = Schema.Struct({
  date: Schema.String,
  startedAt: Schema.NullOr(IsoDateTime),
  endedAt: Schema.NullOr(IsoDateTime),
  markdown: Schema.String,
  path: Schema.String,
});
export type GhostMorningReport = typeof GhostMorningReport.Type;

export const GhostCalendarEvent = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  start: IsoDateTime,
  end: IsoDateTime,
  allDay: Schema.Boolean,
  location: Schema.NullOr(Schema.String),
  calendarName: Schema.NullOr(Schema.String),
});
export type GhostCalendarEvent = typeof GhostCalendarEvent.Type;

/** How far around today the snapshot's calendar reaches; the calendar page pages inside it. */
export const GHOST_CALENDAR_DAYS_BACK = 31;
export const GHOST_CALENDAR_DAYS_AHEAD = 62;

export const GhostTodo = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  done: Schema.Boolean,
  due: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
});
export type GhostTodo = typeof GhostTodo.Type;

const NullableNumber = Schema.NullOr(Schema.Number);

export const GhostHealthSummary = Schema.Struct({
  updatedAt: IsoDateTime,
  day: Schema.String,
  steps: NullableNumber,
  sleepMinutes: NullableNumber,
  restingHeartRate: NullableNumber,
  activeEnergyKcal: NullableNumber,
  series: Schema.Array(
    Schema.Struct({ day: Schema.String, steps: NullableNumber, sleepMinutes: NullableNumber }),
  ),
});
export type GhostHealthSummary = typeof GhostHealthSummary.Type;

export const GhostVaultNoteRef = Schema.Struct({
  path: Schema.String,
  title: Schema.String,
  modifiedAt: IsoDateTime,
  folder: Schema.String,
});
export type GhostVaultNoteRef = typeof GhostVaultNoteRef.Type;

export const GhostDashboardSourceId = Schema.Literals([
  "morning",
  "calendar",
  "todos",
  "health",
  "vault",
]);
export type GhostDashboardSourceId = typeof GhostDashboardSourceId.Type;

export const GhostDashboardSourceState = Schema.Struct({
  id: GhostDashboardSourceId,
  state: Schema.Literals(["ok", "stale", "missing"]),
  detail: Schema.NullOr(Schema.String),
  checkedAt: IsoDateTime,
});
export type GhostDashboardSourceState = typeof GhostDashboardSourceState.Type;

export const GhostDashboardSnapshot = Schema.Struct({
  generatedAt: IsoDateTime,
  morning: Schema.NullOr(GhostMorningReport),
  calendar: Schema.Array(GhostCalendarEvent),
  todos: Schema.Array(GhostTodo),
  health: Schema.NullOr(GhostHealthSummary),
  vaultRecent: Schema.Array(GhostVaultNoteRef),
  sources: Schema.Array(GhostDashboardSourceState),
});
export type GhostDashboardSnapshot = typeof GhostDashboardSnapshot.Type;

export const GhostDashboardTodoToggleInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  done: Schema.Boolean,
});
export type GhostDashboardTodoToggleInput = typeof GhostDashboardTodoToggleInput.Type;

export const GhostDashboardTodoAddInput = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(GHOST_DASHBOARD_TODO_TITLE_MAX_LENGTH)),
  due: Schema.NullOr(YmdDate),
});
export type GhostDashboardTodoAddInput = typeof GhostDashboardTodoAddInput.Type;

const VaultRelativePath = Schema.String.check(Schema.isMaxLength(VAULT_PATH_MAX_LENGTH));

export const GhostVaultListInput = Schema.Struct({ dir: VaultRelativePath });
export type GhostVaultListInput = typeof GhostVaultListInput.Type;

export const GhostVaultListResult = Schema.Struct({
  dirs: Schema.Array(Schema.String),
  notes: Schema.Array(GhostVaultNoteRef),
});
export type GhostVaultListResult = typeof GhostVaultListResult.Type;

export const GhostVaultReadInput = Schema.Struct({ path: VaultRelativePath });
export type GhostVaultReadInput = typeof GhostVaultReadInput.Type;

export const GhostVaultReadResult = Schema.Struct({
  path: Schema.String,
  title: Schema.String,
  markdown: Schema.String,
  modifiedAt: IsoDateTime,
  backlinks: Schema.Array(Schema.String),
  /** Hash of the text on disk; a save names it so a note changed elsewhere is not overwritten. */
  version: Schema.String,
});
export type GhostVaultReadResult = typeof GhostVaultReadResult.Type;

export const GhostVaultSearchInput = Schema.Struct({
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: GHOST_VAULT_SEARCH_LIMIT_MAX })),
});
export type GhostVaultSearchInput = typeof GhostVaultSearchInput.Type;

/** One passage the notes search found. */
export const GhostNotesHit = Schema.Struct({
  path: Schema.String,
  heading: Schema.String,
  line: Schema.Int,
  modifiedAt: IsoDateTime,
  text: Schema.String,
});
export type GhostNotesHit = typeof GhostNotesHit.Type;

export class GhostDashboardError extends Schema.TaggedError<GhostDashboardError>()(
  "GhostDashboardError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class GhostVaultError extends Schema.TaggedError<GhostVaultError>()("GhostVaultError", {
  reason: Schema.Literals([
    "outside_vault",
    "hidden",
    "not_found",
    "not_a_note",
    "read_failed",
    "conflict",
    "exists",
    "invalid_name",
    "write_failed",
    "switched_off",
  ]),
  message: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {}

const GHOST_VAULT_NOTE_MAX_LENGTH = 5_000_000;

export const GhostVaultSaveInput = Schema.Struct({
  path: VaultRelativePath,
  markdown: Schema.String.check(Schema.isMaxLength(GHOST_VAULT_NOTE_MAX_LENGTH)),
  /** `version` from the read this edit started from. */
  baseVersion: Schema.String,
});
export type GhostVaultSaveInput = typeof GhostVaultSaveInput.Type;

export const GhostVaultSaveResult = Schema.Struct({
  version: Schema.String,
  modifiedAt: IsoDateTime,
});
export type GhostVaultSaveResult = typeof GhostVaultSaveResult.Type;

export const GhostVaultCreateInput = Schema.Struct({
  dir: VaultRelativePath,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type GhostVaultCreateInput = typeof GhostVaultCreateInput.Type;

export const GhostVaultCreateResult = Schema.Struct({ path: Schema.String });
export type GhostVaultCreateResult = typeof GhostVaultCreateResult.Type;

/** Every note and the wikilinks between them; `links` holds pairs of indexes into `notes`. */
export const GhostVaultGraph = Schema.Struct({
  notes: Schema.Array(Schema.String),
  links: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});
export type GhostVaultGraph = typeof GhostVaultGraph.Type;

const GhostWorkKind = Schema.Literals([
  "pdf",
  "page",
  "slides",
  "document",
  "sheet",
  "image",
  "video",
  "audio",
]);
export type GhostWorkKind = typeof GhostWorkKind.Type;

/** A finished file one of the app's chats produced or showed. */
export const GhostWork = Schema.Struct({
  /** Names the file in a `ghost-work` asset request; the server maps it back to the path. */
  id: TrimmedNonEmptyString,
  name: Schema.String,
  kind: GhostWorkKind,
  path: Schema.String,
  sizeBytes: Schema.Number,
  modifiedAt: IsoDateTime,
  /** The chat that named the file first. */
  threadId: ThreadId,
  threadTitle: Schema.String,
});
export type GhostWork = typeof GhostWork.Type;

export class GhostWorksError extends Schema.TaggedError<GhostWorksError>()("GhostWorksError", {
  message: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {}

/** The app's folder: the user's memory, notes, to-dos, reports and look live here, and orchestrator
 *  chats (home page, voice agent) start in it. "~" is the user's home. */
export const GHOST_ORCHESTRATOR_PROJECT = "~/Assistant";

/** One picture pasted in the setup window, scaled down by the client first. */
const GhostSetupPhoto = Schema.Struct({
  mimeType: Schema.Literals(["image/jpeg", "image/png", "image/webp"]),
  base64: TrimmedNonEmptyString.check(Schema.isMaxLength(12_000_000)),
});

export const GhostSetupInput = Schema.Struct({
  /** What the user told about themselves; kept as their first memory. */
  about: Schema.String.check(Schema.isMaxLength(4_000)),
  /** Up to two pictures the look is built from; none leaves the look alone. */
  photos: Schema.Array(GhostSetupPhoto).check(Schema.isMaxLength(2)),
  /** One line on what the look should feel like. */
  wish: Schema.String.check(Schema.isMaxLength(1_000)),
  /** Take the finished look the app ships with; `photos` and `wish` do not count then. */
  readyLook: Schema.Boolean,
});
export type GhostSetupInput = typeof GhostSetupInput.Type;

export const GhostSetupResult = Schema.Struct({
  /** Absolute path of the assistant folder. */
  home: TrimmedNonEmptyString,
  /** There is a new look to show: the shipped one, or a first draft from the photos for an AI to refine. */
  drafted: Schema.Boolean,
});
export type GhostSetupResult = typeof GhostSetupResult.Type;

export const GHOST_LOOK_IMAGES = [
  "stage",
  "chat",
  "sidebar",
  "mark",
  "figure",
  "report",
  "glyphs",
  "projects",
] as const;
export type GhostLookImage = (typeof GHOST_LOOK_IMAGES)[number];

/** The user's own look, read from the assistant folder's `Look`. Null while there is none. */
export const GhostLook = Schema.Struct({
  name: Schema.String,
  /** Changes with every saved file of the look. */
  revision: TrimmedNonEmptyString,
  /** `--look-*` and theme custom properties, checked by the server. */
  tokens: Schema.Record(Schema.String, Schema.String),
  /** Extra rules, applied only while this look is on. */
  css: Schema.String,
  /** Signed paths, good for an hour. */
  images: Schema.Record(Schema.String, Schema.String),
  /** What the server left out and why, for the AI that builds the look. */
  problems: Schema.Array(Schema.String),
});
export type GhostLook = typeof GhostLook.Type;

export const GhostRebrandResult = Schema.Struct({
  /** The new app, or null where the app is not a bundle that can be renamed. */
  appPath: Schema.NullOr(Schema.String),
});
export type GhostRebrandResult = typeof GhostRebrandResult.Type;

export class GhostSetupError extends Schema.TaggedError<GhostSetupError>()("GhostSetupError", {
  message: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {}

/** What the voice agent wrote down; the desktop app adds one JSON line per recording. */
export const GhostDictation = Schema.Struct({
  at: IsoDateTime,
  text: Schema.String,
});
export type GhostDictation = typeof GhostDictation.Type;

/** In the server's state folder, which the desktop app shares. */
export const GHOST_DICTATIONS_FILE = "dictations.jsonl";

export class GhostDictationsError extends Schema.TaggedError<GhostDictationsError>()(
  "GhostDictationsError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
