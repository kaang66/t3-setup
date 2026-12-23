/** The app's login vault. Usernames and passwords never appear in any of these shapes. */
import * as Schema from "effect/Schema";

import { EnvironmentId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const TresorSeite = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  /** Origin of the page that takes the password, such as `https://login.example.org`. */
  origin: TrimmedNonEmptyString,
  /**
   * `pausiert`: switched off by the user, or after repeated failures so the account is not locked.
   * `abgelaufen`: a sign-in through Google or Apple that only the user can renew.
   */
  status: Schema.Literals(["frei", "pausiert", "abgelaufen"]),
  zuletztAngemeldet: Schema.NullOr(Schema.String),
  /** Set when this app keeps only the session, no password: the address to sign in again at. */
  sitzungAdresse: Schema.NullOr(Schema.String),
});
export type TresorSeite = typeof TresorSeite.Type;

export const TresorLernenInput = Schema.Struct({
  environmentId: EnvironmentId,
  adresse: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
});
export type TresorLernenInput = typeof TresorLernenInput.Type;

export const TresorLernenErgebnis = Schema.Struct({
  status: Schema.Literals([
    "gemerkt",
    "abgebrochen",
    "gesperrt",
    "ungueltig",
    "nicht-verfuegbar",
    /** Google or Apple refuses to sign in inside this window. */
    "google-abgelehnt",
    /** No page showed whether the sign-in through Google or Apple worked. */
    "nicht-bestaetigt",
  ]),
  seite: Schema.NullOr(TresorSeite),
});
export type TresorLernenErgebnis = typeof TresorLernenErgebnis.Type;

export const TresorFreigabeInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  frei: Schema.Boolean,
});
export type TresorFreigabeInput = typeof TresorFreigabeInput.Type;

export const TresorAnmeldeStatus = Schema.Literals([
  "angemeldet",
  "code-noetig",
  "mensch-noetig",
  "kein-formular",
  "sitzung-abgelaufen",
  "fehlgeschlagen",
  "pausiert",
  "unbekannt",
  "nicht-verfuegbar",
]);
export type TresorAnmeldeStatus = typeof TresorAnmeldeStatus.Type;

/** What an agent gets back. `seiten` lists what it may ask for. */
export const TresorAntwort = Schema.Struct({
  status: Schema.NullOr(TresorAnmeldeStatus),
  seiten: Schema.Array(Schema.Struct({ name: Schema.String, status: Schema.String })),
});
export type TresorAntwort = typeof TresorAntwort.Type;
