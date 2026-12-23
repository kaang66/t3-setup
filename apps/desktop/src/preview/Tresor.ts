/**
 * The app's login vault. Passwords live encrypted on disk (key in the macOS keychain, bound to this
 * app) and are decrypted only here, in the main process. The renderer, the server and agents get
 * site names and a result, never a username or password.
 */
import type {
  EnvironmentId,
  TresorAntwort,
  TresorLernenErgebnis,
  TresorSeite,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as BrowserSession from "./BrowserSession.ts";
import * as DesktopBrowserHost from "./DesktopBrowserHost.ts";
import * as TresorFenster from "./TresorFenster.ts";

/** Sites lock accounts after a few wrong passwords, so the vault stops well before that. */
const MAX_FEHLER = 2;

/** Holds the Google or Apple sign-in between renewals; no browser tab ever uses this scope. */
const EIGENES_PROFIL = "ghost-tresor";
const LEERES_PROFIL = "ghost-tresor-leer";

const Eintrag = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  origin: Schema.String,
  start: Schema.Array(Schema.String),
  benutzer: Schema.String,
  passwort: Schema.String,
  frei: Schema.Boolean,
  fehler: Schema.Int,
  zuletztAngemeldet: Schema.NullOr(Schema.String),
  /** Present for a sign-in through Google or Apple; `benutzer` and `passwort` are then empty. */
  sitzung: Schema.optional(
    Schema.Struct({
      pruefen: Schema.String,
      anmeldeseite: Schema.NullOr(Schema.String),
      abgelaufen: Schema.Boolean,
    }),
  ),
});
type Eintrag = typeof Eintrag.Type;

const Datei = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), verschluesselt: Schema.String }),
);
const Inhalt = Schema.fromJsonString(Schema.Array(Eintrag));
const decodeDatei = Schema.decodeEffect(Datei);
const encodeDatei = Schema.encodeEffect(Datei);
const decodeInhalt = Schema.decodeEffect(Inhalt);
const encodeInhalt = Schema.encodeEffect(Inhalt);

/** Carries no cause: a schema error would quote the decrypted text into the log. */
export class TresorError extends Schema.TaggedError<TresorError>()("TresorError", {
  schritt: Schema.Literals(["lesen", "schreiben", "verschluesselung"]),
}) {
  override get message(): string {
    return this.schritt === "verschluesselung"
      ? "The vault needs the macOS keychain, and it cannot be reached right now."
      : `The vault could not be ${this.schritt === "lesen" ? "read" : "saved"}.`;
  }
}

const istPausiert = (eintrag: Eintrag) => !eintrag.frei || eintrag.fehler >= MAX_FEHLER;

const alsSeite = (eintrag: Eintrag): TresorSeite => ({
  id: eintrag.id,
  name: eintrag.name,
  origin: eintrag.origin,
  status: istPausiert(eintrag) ? "pausiert" : eintrag.sitzung?.abgelaufen ? "abgelaufen" : "frei",
  zuletztAngemeldet: eintrag.zuletztAngemeldet,
  sitzungAdresse: eintrag.sitzung ? (eintrag.start[0] ?? eintrag.origin) : null,
});

/** `campus` finds `campus.example.org`; anything that fits two sites finds none. */
export const findeSeite = <A extends { readonly name: string; readonly origin: string }>(
  seiten: ReadonlyArray<A>,
  gesucht: string,
): A | undefined => {
  const text = gesucht
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "");
  if (text === "") return undefined;
  const hostVon = (seite: A) => new URL(seite.origin).host;
  const genau = seiten.filter((seite) => seite.name === text || hostVon(seite) === text);
  if (genau.length > 0) return genau.length === 1 ? genau[0] : undefined;
  const aehnlich = seiten.filter((seite) =>
    [seite.name, hostVon(seite)].some((host) => host.split(".").includes(text)),
  );
  return aehnlich.length === 1 ? aehnlich[0] : undefined;
};

export class Tresor extends Context.Service<
  Tresor,
  {
    readonly liste: Effect.Effect<ReadonlyArray<TresorSeite>, TresorError>;
    /** Opens a window in which the person signs in once. Only the app's own UI may call this. */
    readonly lernen: (
      environmentId: EnvironmentId,
      adresse: string,
    ) => Effect.Effect<
      TresorLernenErgebnis,
      TresorError | BrowserSession.BrowserSessionGetSessionError
    >;
    readonly freigeben: (
      id: string,
      frei: boolean,
    ) => Effect.Effect<ReadonlyArray<TresorSeite>, TresorError>;
    readonly loeschen: (id: string) => Effect.Effect<ReadonlyArray<TresorSeite>, TresorError>;
    readonly anmelden: (
      browserSession: Electron.Session,
      seite: string | null,
    ) => Effect.Effect<TresorAntwort, TresorError>;
  }
>()("@t3tools/desktop/preview/Tresor") {}

/** The windows, replaceable in tests. */
export interface TresorFensterApi {
  readonly meldeAn: typeof TresorFenster.meldeAn;
  readonly lerne: typeof TresorFenster.lerne;
  readonly lerneSitzung: typeof TresorFenster.lerneSitzung;
  readonly pruefeSitzung: typeof TresorFenster.pruefeSitzung;
}

export const makeMit = Effect.fn("Tresor.makeMit")(function* (fensterApi: TresorFensterApi) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const browserSessions = yield* BrowserSession.BrowserSession;
  const random = yield* SecureRandom.SecureRandom;
  const datei = path.join(environment.stateDir, "tresor.json");
  const dateiSperre = yield* Semaphore.make(1);
  const fensterSperre = yield* Semaphore.make(1);

  const verfuegbar = safeStorage.isEncryptionAvailable.pipe(Effect.orElseSucceed(() => false));

  const lies = Effect.gen(function* () {
    const vorhanden = yield* fileSystem.exists(datei);
    if (!vorhanden) return [];
    const { verschluesselt } = yield* decodeDatei(yield* fileSystem.readFileString(datei));
    const bytes = yield* Effect.fromResult(Base64.decode(verschluesselt));
    return yield* decodeInhalt(yield* safeStorage.decryptString(bytes));
  }).pipe(
    // An unreadable vault must fail here: going on with an empty list would overwrite it.
    // Logs the kind only, for the same reason.
    Effect.tapError((fehler) => Effect.logWarning("login vault file failed", { art: fehler._tag })),
    Effect.mapError(() => new TresorError({ schritt: "lesen" })),
  );

  const schreibe = Effect.fn("Tresor.schreibe")(function* (eintraege: ReadonlyArray<Eintrag>) {
    if (!(yield* verfuegbar)) return yield* new TresorError({ schritt: "verschluesselung" });
    const neu = `${datei}.${process.pid}.tmp`;
    yield* Effect.gen(function* () {
      const bytes = yield* safeStorage.encryptString(yield* encodeInhalt(eintraege));
      const text = yield* encodeDatei({ version: 1, verschluesselt: Base64.encode(bytes) });
      yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
      yield* fileSystem.writeFileString(neu, text, { mode: 0o600 });
      yield* fileSystem.rename(neu, datei);
    }).pipe(
      Effect.ensuring(fileSystem.remove(neu, { force: true }).pipe(Effect.ignore)),
      Effect.tapError((fehler) =>
        Effect.logWarning("login vault file failed", { art: fehler._tag }),
      ),
      Effect.mapError(() => new TresorError({ schritt: "schreiben" })),
    );
  });

  const aendere = (aenderung: (alt: ReadonlyArray<Eintrag>) => ReadonlyArray<Eintrag>) =>
    dateiSperre.withPermits(1)(
      Effect.gen(function* () {
        const neu = aenderung(yield* lies);
        yield* schreibe(neu);
        return neu.map(alsSeite);
      }),
    );
  const aendereEinen = (id: string, aenderung: (alt: Eintrag) => Eintrag) =>
    aendere((alle) => alle.map((eintrag) => (eintrag.id === id ? aenderung(eintrag) : eintrag)));

  const liste = dateiSperre
    .withPermits(1)(lies)
    .pipe(Effect.map((alle) => alle.map(alsSeite)));

  return Tresor.of({
    liste,
    lernen: Effect.fn("Tresor.lernen")(function* (environmentId, eingabe) {
      const ohneSeite = (status: TresorLernenErgebnis["status"]) => ({ status, seite: null });
      const adresse = TresorFenster.pruefeAdresse(eingabe);
      if (adresse === null) return ohneSeite("ungueltig");
      if (TresorFenster.istGesperrt(adresse)) return ohneSeite("gesperrt");
      if (!(yield* verfuegbar)) return ohneSeite("nicht-verfuegbar");
      // The default browser profile's scope is the environment id.
      const browserSession = yield* browserSessions.getSession(environmentId);
      const { host: name, origin } = new URL(adresse);
      const bekannt = (yield* dateiSperre.withPermits(1)(lies)).find((alt) => alt.name === name);
      const gelernt = bekannt?.sitzung
        ? { status: "fremdkonto" as const }
        : yield* Effect.promise(() => fensterApi.lerne(browserSession, adresse));
      let angaben: Pick<Eintrag, "start" | "origin" | "benutzer" | "passwort" | "sitzung">;
      if (gelernt.status === "gemerkt") {
        angaben = gelernt.zugang;
      } else if (gelernt.status === "fremdkonto") {
        const profile = {
          eigenes: yield* browserSessions.getSession(EIGENES_PROFIL),
          ziel: browserSession,
          leer: yield* browserSessions.getSession(LEERES_PROFIL, false),
        };
        const ergebnis = yield* Effect.promise(() => fensterApi.lerneSitzung(profile, adresse));
        if (ergebnis.status !== "gemerkt") return ohneSeite(ergebnis.status);
        const sitzung = { ...ergebnis.sitzung, abgelaufen: false };
        angaben = { start: [adresse], origin, benutzer: "", passwort: "", sitzung };
      } else {
        return ohneSeite(gelernt.status);
      }
      const jetzt = DateTime.formatIso(yield* DateTime.now);
      const id = yield* random.uuidV4();
      const neu: Eintrag = {
        id,
        name,
        ...angaben,
        frei: true,
        fehler: 0,
        zuletztAngemeldet: jetzt,
      };
      yield* aendere((alle) => [...alle.filter((alt) => alt.name !== name), neu]);
      return { status: "gemerkt" as const, seite: alsSeite(neu) };
    }),
    freigeben: Effect.fn("Tresor.freigeben")(function (id, frei) {
      return aendereEinen(id, (alt) => ({ ...alt, frei, fehler: 0 }));
    }),
    loeschen: Effect.fn("Tresor.loeschen")(function* (id) {
      const alle = yield* dateiSperre.withPermits(1)(lies);
      const sitzungen = alle.filter((eintrag) => eintrag.sitzung);
      if (sitzungen.length === 1 && sitzungen[0]?.id === id) {
        // The last one that needs it: sign the vault's own profile out of Google and Apple too.
        const fehler = () => new TresorError({ schritt: "schreiben" });
        const eigenes = yield* browserSessions.getSession(EIGENES_PROFIL).pipe(
          Effect.tapError(() => Effect.logWarning("login vault profile could not be opened")),
          Effect.mapError(fehler),
        );
        yield* Effect.tryPromise({ try: () => eigenes.clearData(), catch: fehler });
      }
      return yield* aendere((jetzige) => jetzige.filter((eintrag) => eintrag.id !== id));
    }),
    anmelden: Effect.fn("Tresor.anmelden")(function* (browserSession, gesucht) {
      // One at a time, so two agents cannot spend both attempts on the same account.
      return yield* fensterSperre.withPermits(1)(
        Effect.gen(function* () {
          const alle = yield* dateiSperre.withPermits(1)(lies);
          const seiten = alle.map(alsSeite).map(({ name, status }) => ({ name, status }));
          if (gesucht === null) return { status: null, seiten };
          const eintrag = findeSeite(alle, gesucht);
          if (!eintrag) return { status: "unbekannt" as const, seiten };
          if (istPausiert(eintrag) || TresorFenster.istGesperrt(eintrag.origin)) {
            return { status: "pausiert" as const, seiten };
          }
          const { sitzung } = eintrag;
          if (sitzung) {
            const status = yield* Effect.promise(() =>
              fensterApi.pruefeSitzung(browserSession, sitzung),
            );
            if (status === "angemeldet" || status === "sitzung-abgelaufen") {
              const abgelaufen = status === "sitzung-abgelaufen";
              yield* aendereEinen(eintrag.id, (alt) =>
                alt.sitzung ? { ...alt, sitzung: { ...alt.sitzung, abgelaufen } } : alt,
              );
            }
            return { status, seiten };
          }
          const { status, start } = yield* Effect.promise(() =>
            fensterApi.meldeAn(browserSession, eintrag),
          );
          const jetzt = DateTime.formatIso(yield* DateTime.now);
          yield* aendereEinen(eintrag.id, (alt) => ({
            ...alt,
            start: start === null ? alt.start : [...new Set([start, ...alt.start])],
            fehler:
              status === "fehlgeschlagen"
                ? alt.fehler + 1
                : status === "angemeldet"
                  ? 0
                  : alt.fehler,
            zuletztAngemeldet: status === "angemeldet" ? jetzt : alt.zuletztAngemeldet,
          }));
          return { status, seiten };
        }),
      );
    }),
  });
});

export const layer = Layer.effect(Tresor, makeMit(TresorFenster));

/** Answers what agents ask through the server. */
export const layerAnfragen = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* DesktopBrowserHost.DesktopBrowserHost;
    const tresor = yield* Tresor;
    yield* host.tresorAnfragen.pipe(
      Stream.runForEach(({ browserSession, seite, antworte }) =>
        tresor.anmelden(browserSession, seite).pipe(
          Effect.catchCause(() =>
            Effect.logWarning("login vault request failed").pipe(
              Effect.as({ status: "nicht-verfuegbar" as const, seiten: [] }),
            ),
          ),
          Effect.flatMap((antwort) => Effect.sync(() => antworte(antwort))),
          Effect.forkScoped,
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
