import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { EnvironmentId, type TresorAnmeldeStatus } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as BrowserSession from "./BrowserSession.ts";
import * as Tresor from "./Tresor.ts";

const umgebung = EnvironmentId.make("tresor-test");
const browserSession = {} as Electron.Session;
const sitzung = { pruefen: "https://example.test/post", anmeldeseite: "https://example.test/rein" };
const umkehren = (bytes: Uint8Array) => bytes.map((byte) => byte ^ 0x5a);

const mitTresor = <A, E>(
  test: (teile: {
    readonly tresor: Tresor.Tresor["Service"];
    readonly datei: string;
    readonly ergebnis: (status: TresorAnmeldeStatus) => void;
    readonly versuche: () => number;
    readonly ueberGoogle: () => void;
    readonly geleert: () => number;
  }) => Effect.Effect<A, E, FileSystem.FileSystem>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stateDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "tresor-test-" });
    let status: TresorAnmeldeStatus = "angemeldet";
    let versuche = 0;
    let google = false;
    let geleert = 0;
    const tresor = yield* Tresor.makeMit({
      lerne: (_session, adresse) =>
        Promise.resolve(
          google
            ? { status: "fremdkonto" }
            : {
                status: "gemerkt",
                zugang: {
                  start: [adresse],
                  origin: "https://login.example.test",
                  benutzer: "test-benutzer",
                  passwort: "test-passwort",
                },
              },
        ),
      lerneSitzung: () => Promise.resolve({ status: "gemerkt", sitzung }),
      pruefeSitzung: () => Promise.resolve(status),
      meldeAn: (_session, zugang) => {
        versuche += 1;
        return Promise.resolve({ status, start: zugang.start[0] ?? null });
      },
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
            stateDir,
          } as DesktopEnvironment.DesktopEnvironment["Service"]),
          Layer.succeed(BrowserSession.BrowserSession, {
            getSession: (scope: string) =>
              Effect.succeed(
                scope === "ghost-tresor"
                  ? { clearData: () => Promise.resolve(void (geleert += 1)) }
                  : browserSession,
              ),
          } as unknown as BrowserSession.BrowserSession["Service"]),
          Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
            isEncryptionAvailable: Effect.succeed(true),
            encryptString: (text: string) =>
              Effect.succeed(umkehren(new TextEncoder().encode(text))),
            decryptString: (bytes: Uint8Array) =>
              Effect.succeed(new TextDecoder().decode(umkehren(bytes))),
            selectedStorageBackend: Effect.succeedNone,
          }),
          NodeCrypto.layer,
        ),
      ),
    );
    return yield* test({
      tresor,
      datei: path.join(stateDir, "tresor.json"),
      ergebnis: (neu) => {
        status = neu;
      },
      versuche: () => versuche,
      ueberGoogle: () => {
        google = true;
      },
      geleert: () => geleert,
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("Tresor", () => {
  it.effect("remembers a site without ever handing out the username or password", () =>
    mitTresor(({ tresor, datei }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const gelernt = yield* tresor.lernen(umgebung, "campus.example.test");
        const liste = yield* tresor.liste;
        const antwort = yield* tresor.anmelden(browserSession, "campus");
        assert.equal(gelernt.status, "gemerkt");
        assert.equal(antwort.status, "angemeldet");
        assert.deepEqual(antwort.seiten, [{ name: "campus.example.test", status: "frei" }]);
        const text = yield* fileSystem.readFileString(datei);
        assert.notMatch(
          JSON.stringify([gelernt, liste, antwort]) + text,
          /test-benutzer|test-passwort/,
        );
        assert.equal((yield* fileSystem.stat(datei)).mode & 0o777, 0o600);
      }),
    ),
  );

  it.effect("stops after two wrong passwords until the user releases the site again", () =>
    mitTresor(({ tresor, ergebnis, versuche }) =>
      Effect.gen(function* () {
        yield* tresor.lernen(umgebung, "campus.example.test");
        ergebnis("fehlgeschlagen");
        for (const erwartet of ["fehlgeschlagen", "fehlgeschlagen", "pausiert", "pausiert"]) {
          assert.equal((yield* tresor.anmelden(browserSession, "campus")).status, erwartet);
        }
        assert.equal(versuche(), 2);
        const [seite] = yield* tresor.liste;
        assert.equal(seite!.status, "pausiert");
        yield* tresor.freigeben(seite!.id, true);
        ergebnis("angemeldet");
        assert.equal((yield* tresor.anmelden(browserSession, "campus")).status, "angemeldet");
        yield* tresor.freigeben(seite!.id, false);
        assert.equal((yield* tresor.anmelden(browserSession, "campus")).status, "pausiert");
        assert.deepEqual(yield* tresor.loeschen(seite!.id), []);
        assert.equal((yield* tresor.anmelden(browserSession, "campus")).status, "unbekannt");
      }),
    ),
  );

  it.effect("keeps a Google sign-in as a session, says when it ran out and forgets it", () =>
    mitTresor(({ tresor, ergebnis, versuche, ueberGoogle, geleert }) =>
      Effect.gen(function* () {
        ueberGoogle();
        const gelernt = yield* tresor.lernen(umgebung, "example.test/post");
        assert.equal(gelernt.seite?.sitzungAdresse, "https://example.test/post");
        const status = (yield* tresor.anmelden(browserSession, "example")).status;
        assert.equal(status, "angemeldet");
        ergebnis("sitzung-abgelaufen");
        for (let i = 0; i < 3; i += 1) {
          const antwort = yield* tresor.anmelden(browserSession, "example");
          assert.equal(antwort.status, "sitzung-abgelaufen");
        }
        assert.equal((yield* tresor.liste)[0]?.status, "abgelaufen");
        const erneuert = yield* tresor.lernen(umgebung, "example.test/post");
        assert.equal(erneuert.seite?.status, "frei");
        assert.equal(versuche(), 0);
        assert.deepEqual(yield* tresor.loeschen(erneuert.seite!.id), []);
        assert.equal(geleert(), 1);
      }),
    ),
  );

  it.effect("refuses payment sites and plain http", () =>
    mitTresor(({ tresor }) =>
      Effect.gen(function* () {
        assert.equal((yield* tresor.lernen(umgebung, "paypal.com")).status, "gesperrt");
        assert.equal((yield* tresor.lernen(umgebung, "http://example.test")).status, "ungueltig");
        assert.deepEqual(yield* tresor.liste, []);
      }),
    ),
  );

  it.effect("leaves an unreadable vault file alone", () =>
    mitTresor(({ tresor, datei }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        yield* fileSystem.writeFileString(datei, "kaputt");
        const fehler = yield* Effect.flip(tresor.lernen(umgebung, "campus.example.test"));
        assert.equal(fehler._tag, "TresorError");
        assert.equal(yield* fileSystem.readFileString(datei), "kaputt");
      }),
    ),
  );

  it("picks a site only when the name is unambiguous", () => {
    const seiten = [
      { name: "campus.example.org", origin: "https://login.example.org" },
      { name: "moodle.example.org", origin: "https://login.example.org" },
    ];
    assert.equal(Tresor.findeSeite(seiten, "CAMPUS"), seiten[0]);
    assert.equal(Tresor.findeSeite(seiten, "https://campus.example.org/my/"), seiten[0]);
    assert.isUndefined(Tresor.findeSeite(seiten, "example.org"));
    assert.isUndefined(Tresor.findeSeite(seiten, "login.example.org"));
    assert.isUndefined(Tresor.findeSeite(seiten, " "));
  });
});
