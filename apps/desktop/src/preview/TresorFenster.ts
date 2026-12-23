// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- Electron window automation outside the Effect runtime.
/**
 * The vault's own windows. Agents drive only `<webview>` tabs, so nothing they run can see a page
 * a password is typed into. Both windows share the tab's browser session: its cookies are the result.
 */
import * as Electron from "electron";
import type { TresorAnmeldeStatus } from "@t3tools/contracts";

import { APP_BASE_NAME } from "../app/DesktopEnvironment.ts";

export interface TresorZugang {
  /** Addresses that lead to the form, best first. A form's own address often works only once. */
  readonly start: ReadonlyArray<string>;
  readonly origin: string;
  readonly benutzer: string;
  readonly passwort: string;
}

/** How to tell whether a sign-in without a password, such as through Google, still holds. */
export interface TresorSitzung {
  /** A page that shows whether the person is signed in. */
  readonly pruefen: string;
  /** Where that page leads once they are not; null when it leads straight to Google or Apple. */
  readonly anmeldeseite: string | null;
}

const FORMULAR_WARTEN_MS = 8_000;
const ERGEBNIS_WARTEN_MS = 15_000;
const LADEN_MS = 20_000;
const TAKT_MS = 250;
const SITZUNG_RUHE_MS = 2_000;

// A floor, not a complete list: the user still releases every site one by one.
const ZAHLUNG =
  /paypal|klarna|stripe|revolut|sparkasse|comdirect|consors|traderepublic|scalable|coinbase|binance|bitpanda|bitvavo|bitcoin|giropay|paydirekt|alipay|sparda|adyen|mollie|skrill|neteller|paysafe|westernunion|moneygram|mastercard|americanexpress|raiffeisen|flatex|etoro|robinhood/;
const ZAHLUNG_NAMEN = new Set(
  "n26 c24 bunq vivid wero kraken ing ing-diba dkb wise visa visaonline norisbank barclays barclaycard santander hypovereinsbank chase pay payments wallet zinia sumup cash square".split(
    " ",
  ),
);
/** Accounts that can reset most other passwords. A Google sign-in sets YouTube cookies as well. */
const SCHLUESSELKONTO = /(^|\.)(google|gmail|googlemail|youtube|apple|icloud)\.[a-z.]+$/;

const istSchluesselkonto = (adresse: string): boolean =>
  URL.canParse(adresse) && SCHLUESSELKONTO.test(new URL(adresse).hostname.toLowerCase());

/** Google's own page for "this browser or app may not be secure". A limit to report, not to dodge. */
const ABGELEHNT = /\/signin\/rejected|\/signin\/oauth\/error|disallowed_useragent/;
export const istAbgelehnt = (adresse: string): boolean =>
  istSchluesselkonto(adresse) && ABGELEHNT.test(adresse);

const gleicheSeite = (a: string, b: string | null): boolean => {
  if (b === null || !URL.canParse(a) || !URL.canParse(b)) return false;
  const [x, y] = [new URL(a), new URL(b)];
  return x.origin === y.origin && x.pathname === y.pathname;
};

export const istGesperrt = (adresse: string): boolean => {
  const host = new URL(adresse).hostname.toLowerCase();
  if (SCHLUESSELKONTO.test(host) || ZAHLUNG.test(host)) return true;
  return (
    host.split(".").some((teil) => ZAHLUNG_NAMEN.has(teil)) ||
    host.split(/[.-]/).some((teil) => /^bank(?!rott)|banking|(?<!daten)bank(en)?$/.test(teil))
  );
};

/** Encrypted pages only; plain http stays possible for a server on this machine. */
export const pruefeAdresse = (eingabe: string): string | null => {
  const text = eingabe.trim();
  const adresse = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(adresse)) return null;
  const url = new URL(adresse);
  const lokal = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(lokal && url.protocol === "http:")) return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
};

const FELDER = `
  const sichtbar = (e) => !e.disabled && !e.readOnly && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const eingaben = [...document.querySelectorAll("input")].filter(sichtbar);
  const ist = (e, muster) => muster.test([e.name, e.id, e.autocomplete, e.placeholder].join(" "));
  // A "show password" button turns the field into plain text; it stays the password field.
  const geheim = (globalThis.__tresorFelder ??= new WeakSet());
  for (const e of eingaben) if (e.type === "password") geheim.add(e);
  const codeFeld = eingaben.find((e) => e.autocomplete === "one-time-code" || (!geheim.has(e) && ist(e, /\\b(otp|totp|2fa|mfa)\\b|one.?time|verif.*code|sicherheitscode/i)));
  const passwortFeld = eingaben.find((e) => geheim.has(e) && e !== codeFeld && e.autocomplete !== "new-password");
  const textFelder = eingaben.filter((e) => ["text", "email", "tel", ""].includes(e.type) && !geheim.has(e) && e !== codeFeld && !ist(e, /search|suche|captcha/i));
  const imFormular = passwortFeld && passwortFeld.form ? textFelder.filter((e) => e.form === passwortFeld.form) : textFelder;
  // The first step of a two-step login often has one plain field named anything.
  const einzeln = textFelder.filter((e) => e.form).length === 1 ? textFelder.find((e) => e.form) : undefined;
  const benutzerFeld = imFormular.find((e) => ist(e, /user|login|mail|account|benutzer|kennung|username/i)) ?? (passwortFeld ? imFormular[0] : einzeln);
`;

interface Lage {
  readonly passwort: boolean;
  readonly benutzer: boolean;
  readonly code: boolean;
  readonly mensch: boolean;
}

export const LAGE = `(() => { ${FELDER}
  const mensch = [...document.querySelectorAll("iframe[src*='captcha'], iframe[src*='challenges.cloudflare.com'], .nc_wrapper, .nc-container, #baxia-dialog-content")].some((e) => !e.closest(".grecaptcha-badge") && e.getClientRects().length > 0 && e.getBoundingClientRect().height > 30);
  return { passwort: !!passwortFeld, benutzer: !!benutzerFeld, code: !!codeFeld, mensch };
})()`;

const ausfuellen = (zugang: TresorZugang) => `(() => {
  if (location.origin !== ${JSON.stringify(zugang.origin)}) return false;
  ${FELDER}
  const setze = (feld, wert) => {
    feld.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, wert);
    feld.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    feld.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (benutzerFeld) setze(benutzerFeld, ${JSON.stringify(zugang.benutzer)});
  if (passwortFeld) setze(passwortFeld, ${JSON.stringify(zugang.passwort)});
  const feld = passwortFeld ?? benutzerFeld;
  if (!feld) return false;
  setTimeout(() => {
    const knopf = (feld.form ?? document).querySelector("button[type=submit], input[type=submit], form button:not([type=button]):not([type=reset])");
    if (knopf) knopf.click();
    else if (feld.form) feld.form.requestSubmit();
    else for (const art of ["keydown", "keypress", "keyup"]) feld.dispatchEvent(new KeyboardEvent(art, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
  }, 50);
  return true;
})()`;

/** Resolves with the typed values once the person submits. */
const ZUSEHEN = `new Promise((fertig) => {
  if (globalThis.__tresor) return fertig(null);
  globalThis.__tresor = true;
  const lies = () => { ${FELDER}
    const benutzer = benutzerFeld ? benutzerFeld.value : "";
    const passwort = passwortFeld ? passwortFeld.value : "";
    if (!benutzer && !passwort) return;
    globalThis.__tresor = false;
    for (const art of arten) removeEventListener(art, hoere, true);
    fertig({ benutzer, passwort });
  };
  const arten = ["submit", "click", "keydown"];
  const hoere = (e) => {
    if (e.type === "keydown" && e.key !== "Enter") return;
    if (e.type === "click" && !(e.target instanceof Element && e.target.closest("button, input[type=submit], [role=button], a"))) return;
    lies();
  };
  for (const art of arten) addEventListener(art, hoere, true);
})`;

const warte = (ms: number) => new Promise<void>((fertig) => setTimeout(fertig, ms));

/** A frame can navigate away while it runs a script; that is an answer of its own. */
const imRahmen = async <A>(rahmen: Electron.WebFrameMain, skript: string): Promise<A | null> => {
  try {
    return await Promise.race([
      rahmen.executeJavaScript(skript) as Promise<A>,
      warte(2_000).then(() => null),
    ]);
  } catch {
    return null;
  }
};

const rahmenVon = (fenster: Electron.BrowserWindow): ReadonlyArray<Electron.WebFrameMain> => {
  try {
    return fenster.webContents.mainFrame.framesInSubtree;
  } catch {
    return [];
  }
};

const lageVon = async (fenster: Electron.BrowserWindow) =>
  Promise.all(
    rahmenVon(fenster).map(async (rahmen) => ({
      rahmen,
      origin: rahmen.origin,
      lage: await imRahmen<Lage>(rahmen, LAGE),
    })),
  );

const WEB_EINSTELLUNGEN = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  backgroundThrottling: false,
  devTools: false,
} satisfies Electron.WebPreferences;

const neuesFenster = (browserSession: Electron.Session, sichtbar: boolean) => {
  const fenster = new Electron.BrowserWindow({
    show: sichtbar,
    width: 1100,
    height: 820,
    title: `${APP_BASE_NAME} vault`,
    webPreferences: { ...WEB_EINSTELLUNGEN, session: browserSession },
  });
  fenster.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  fenster.webContents.on("will-prevent-unload", (ereignis) => ereignis.preventDefault());
  return fenster;
};

const lade = (fenster: Electron.BrowserWindow, adresse: string) =>
  Promise.race([
    // A redirect or a script that navigates on rejects the first load; the page still arrives.
    fenster.loadURL(adresse).catch(() => undefined),
    warte(LADEN_MS),
  ]);

const sucheFormular = async (
  fenster: Electron.BrowserWindow,
  origin: string,
  passt: (lage: Lage) => boolean,
) => {
  const ende = Date.now() + FORMULAR_WARTEN_MS;
  while (Date.now() < ende && !fenster.isDestroyed()) {
    const treffer = (await lageVon(fenster)).find(
      (eintrag) => eintrag.origin === origin && eintrag.lage !== null && passt(eintrag.lage),
    );
    if (treffer) return treffer;
    await warte(TAKT_MS);
  }
  return undefined;
};

export interface AnmeldeErgebnis {
  readonly status: TresorAnmeldeStatus;
  /** The start address that led to the form, to try first next time. */
  readonly start: string | null;
}

/** Signs in once. It never retries a password, because sites lock accounts for that. */
export const meldeAn = async (
  browserSession: Electron.Session,
  zugang: TresorZugang,
): Promise<AnmeldeErgebnis> => {
  const fenster = neuesFenster(browserSession, false);
  try {
    for (const start of zugang.start) {
      await lade(fenster, start);
      const formular = await sucheFormular(
        fenster,
        zugang.origin,
        (lage) => lage.passwort || lage.benutzer,
      );
      if (!formular) continue;
      await imRahmen(formular.rahmen, ausfuellen(zugang));
      if (!formular.lage?.passwort) {
        const zweite = await sucheFormular(fenster, zugang.origin, (lage) => lage.passwort);
        if (!zweite) {
          const mensch = (await lageVon(fenster)).some((eintrag) => eintrag.lage?.mensch);
          return { status: mensch ? "mensch-noetig" : "fehlgeschlagen", start };
        }
        await imRahmen(zweite.rahmen, ausfuellen(zugang));
      }
      return { status: await ergebnis(fenster), start };
    }
    return { status: "kein-formular", start: null };
  } finally {
    if (!fenster.isDestroyed()) fenster.destroy();
  }
};

const ergebnis = async (fenster: Electron.BrowserWindow): Promise<TresorAnmeldeStatus> => {
  const ende = Date.now() + ERGEBNIS_WARTEN_MS;
  let ruhig = 0;
  let mensch = false;
  while (Date.now() < ende) {
    await warte(TAKT_MS);
    const lagen = (await lageVon(fenster)).flatMap(({ lage }) => (lage === null ? [] : [lage]));
    if (lagen.some((lage) => lage.code)) return "code-noetig";
    mensch = lagen.some((lage) => lage.mensch);
    const fort =
      lagen.length > 0 &&
      !mensch &&
      !fenster.webContents.isLoading() &&
      !lagen.some((l) => l.passwort);
    // Between two pages there is no field either, so the page has to stay that way for a second.
    ruhig = fort ? ruhig + 1 : 0;
    if (ruhig * TAKT_MS >= 1_000) return "angemeldet";
  }
  return mensch ? "mensch-noetig" : "fehlgeschlagen";
};

export type LernErgebnis =
  | { readonly status: "gemerkt"; readonly zugang: TresorZugang }
  /** The site signs in through a popup, Google or Apple: `lerneSitzung` has to take over. */
  | { readonly status: "fremdkonto" }
  | { readonly status: "abgebrochen" | "gesperrt" };

interface LernOptionen {
  readonly sichtbar?: boolean;
  readonly geoeffnet?: (fenster: Electron.BrowserWindow) => void;
}

/** No address bar here, so the title has to say which site the person is typing into. */
const zeigeHost = (fenster: Electron.BrowserWindow, zusatz = "") => {
  if (fenster.isDestroyed()) return;
  const url = fenster.webContents.getURL();
  const host = URL.canParse(url) ? new URL(url).host : "";
  fenster.setTitle(`${APP_BASE_NAME} vault: ${host}${zusatz}`);
};

/**
 * Opens a window, lets the person sign in and returns what they typed once the password field is
 * gone. The window stays open after that, so they can finish a code or look around.
 */
export const lerne = async (
  browserSession: Electron.Session,
  adresse: string,
  optionen: LernOptionen = {},
): Promise<LernErgebnis> => {
  const fenster = neuesFenster(browserSession, optionen.sichtbar ?? true);
  const { webContents } = fenster;
  const wege: Array<string> = [adresse];
  let benutzer = "";
  let gelesen: { readonly zugang: TresorZugang } | null = null;
  let popup = false;
  webContents.setWindowOpenHandler(({ disposition }) => {
    popup ||= disposition === "new-window";
    return { action: "deny" };
  });
  fenster.on("page-title-updated", (ereignis) => ereignis.preventDefault());
  webContents.on("did-navigate", () => zeigeHost(fenster));
  webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument && /^https?:/.test(details.url)) {
      wege.push(details.url);
    }
  });
  const seheZu = async (rahmen: Electron.WebFrameMain) => {
    const { origin } = rahmen;
    const weg = wege.slice(-3).toReversed();
    let werte: { readonly benutzer: string; readonly passwort: string } | null;
    try {
      werte = await (rahmen.executeJavaScript(ZUSEHEN) as Promise<typeof werte>);
    } catch {
      return;
    }
    if (werte === null) return;
    if (werte.benutzer !== "") benutzer = werte.benutzer;
    if (werte.passwort !== "" && pruefeAdresse(origin) !== null) {
      gelesen = {
        zugang: {
          // The page before the form first: the form's own address often holds a one-time token.
          start: [...new Set([weg[1], weg[0], weg[2], adresse])].filter((w) => w !== undefined),
          origin,
          benutzer,
          passwort: werte.passwort,
        },
      };
    }
  };
  optionen.geoeffnet?.(fenster);
  void lade(fenster, adresse);
  let ruhig = 0;
  while (!fenster.isDestroyed()) {
    for (const rahmen of rahmenVon(fenster)) void seheZu(rahmen);
    await warte(TAKT_MS);
    if (fenster.isDestroyed()) break;
    const url = webContents.getURL();
    if (popup || istSchluesselkonto(url)) {
      fenster.destroy();
      return { status: "fremdkonto" };
    }
    if (/^https?:/.test(url) && istGesperrt(url)) {
      fenster.destroy();
      return { status: "gesperrt" };
    }
    const aktuell = gelesen as { readonly zugang: TresorZugang } | null;
    if (aktuell === null) continue;
    if (istGesperrt(aktuell.zugang.origin)) {
      fenster.destroy();
      return { status: "gesperrt" };
    }
    const lagen = (await lageVon(fenster)).flatMap(({ lage }) => (lage === null ? [] : [lage]));
    const fort =
      lagen.length > 0 &&
      !fenster.isDestroyed() &&
      !webContents.isLoading() &&
      !lagen.some((lage) => lage.passwort || lage.mensch);
    ruhig = fort ? ruhig + 1 : 0;
    if (ruhig * TAKT_MS < 1_000) continue;
    zeigeHost(fenster, " (saved, you can close this window)");
    return { status: "gemerkt", zugang: aktuell.zugang };
  }
  return { status: "abgebrochen" };
};

/** Whether the browser profile is still signed in. Only looks: no typing, no clicking. */
export const pruefeSitzung = async (
  browserSession: Electron.Session,
  sitzung: TresorSitzung,
): Promise<TresorAnmeldeStatus> => {
  const fenster = neuesFenster(browserSession, false);
  const { webContents } = fenster;
  let antwort = 0;
  let zuletzt = "";
  let ruhig = 0;
  webContents.on("did-navigate", (_ereignis, _url, code) => {
    antwort = code;
  });
  try {
    await lade(fenster, sitzung.pruefen);
    const ende = Date.now() + ERGEBNIS_WARTEN_MS;
    while (Date.now() < ende) {
      await warte(TAKT_MS);
      const url = webContents.getURL();
      if (istSchluesselkonto(url)) return "sitzung-abgelaufen";
      ruhig = url === zuletzt && !webContents.isLoadingMainFrame() ? ruhig + 1 : 0;
      zuletzt = url;
      if (ruhig * TAKT_MS < SITZUNG_RUHE_MS) continue;
      if (gleicheSeite(url, sitzung.anmeldeseite) || antwort === 401) return "sitzung-abgelaufen";
      // Offline or a server error proves neither.
      if (antwort < 200 || antwort >= 400) return "fehlgeschlagen";
      const lagen = (await lageVon(fenster)).flatMap(({ lage }) => (lage === null ? [] : [lage]));
      if (lagen.some((lage) => lage.passwort)) return "sitzung-abgelaufen";
      if (lagen.some((lage) => lage.mensch)) return "mensch-noetig";
      if (lagen.length > 0) return "angemeldet";
    }
    return "fehlgeschlagen";
  } finally {
    if (!fenster.isDestroyed()) fenster.destroy();
  }
};

const uebertrageCookies = async (von: Electron.Session, nach: Electron.Session) => {
  for (const cookie of await von.cookies.get({})) {
    const host = (cookie.domain ?? "").replace(/^\./, "");
    // Agents drive the target profile, so Google, Apple and payment cookies stay behind.
    if (host === "" || istGesperrt(`https://${host}`)) continue;
    const { name, value, path = "/", secure = false, httpOnly = false, sameSite } = cookie;
    await nach.cookies
      .set({
        url: `${secure ? "https" : "http"}://${host}${path}`,
        name,
        value,
        path,
        secure,
        httpOnly,
        sameSite,
        ...(cookie.hostOnly ? {} : { domain: host }),
        ...(cookie.expirationDate === undefined ? {} : { expirationDate: cookie.expirationDate }),
      })
      // One refused cookie is no reason to stop: `pruefeSitzung` decides whether the rest is enough.
      .catch(() => undefined);
  }
};

export interface SitzungsProfile {
  /** The vault's own profile. It keeps the Google or Apple sign-in, where no agent has a tab. */
  readonly eigenes: Electron.Session;
  /** The profile agents use. It gets the site's cookies only. */
  readonly ziel: Electron.Session;
  /** Never signed in anywhere: shows what the site looks like to a stranger. */
  readonly leer: Electron.Session;
}

export type SitzungsErgebnis =
  | { readonly status: "gemerkt"; readonly sitzung: TresorSitzung }
  | { readonly status: "abgebrochen" | "gesperrt" | "google-abgelehnt" | "nicht-bestaetigt" };

const SCHLUESSELKONTO_SEITEN = [
  "https://accounts.google.com",
  "https://www.google.com",
  "https://appleid.apple.com",
];

/**
 * Lets the person sign in through Google, Apple or another popup. Nothing they type is read. The
 * site counts as remembered only once a page tells their profile apart from a stranger's.
 */
export const lerneSitzung = async (
  profile: SitzungsProfile,
  adresse: string,
  optionen: LernOptionen = {},
): Promise<SitzungsErgebnis> => {
  // Start signed out, so the cookies found at the end belong to this sign-in.
  await profile.eigenes.clearData({ excludeOrigins: SCHLUESSELKONTO_SEITEN });
  const sichtbar = optionen.sichtbar ?? true;
  const fenster = neuesFenster(profile.eigenes, sichtbar);
  const { webContents } = fenster;
  const popups = new Set<Electron.BrowserWindow>();
  let vorher: string | null = null;
  let anmeldeseite: string | null = null;
  let fremd = false;
  let ruhig = 0;
  const merke = (url: string) => {
    if (istSchluesselkonto(url)) {
      fremd = true;
      anmeldeseite = vorher;
    } else {
      vorher = url;
    }
  };
  fenster.on("page-title-updated", (ereignis) => ereignis.preventDefault());
  webContents.on("did-navigate", (_ereignis, url) => {
    merke(url);
    zeigeHost(fenster);
  });
  webContents.on("did-navigate-in-page", (_ereignis, url, hauptrahmen) => {
    if (hauptrahmen) merke(url);
  });
  webContents.setWindowOpenHandler(({ disposition }) =>
    disposition === "new-window"
      ? {
          action: "allow",
          overrideBrowserWindowOptions: { show: sichtbar, webPreferences: WEB_EINSTELLUNGEN },
        }
      : { action: "deny" },
  );
  webContents.on("did-create-window", (popup) => {
    fremd = true;
    anmeldeseite = webContents.getURL();
    popups.add(popup);
    popup.on("closed", () => popups.delete(popup));
    popup.on("page-title-updated", (ereignis) => ereignis.preventDefault());
    popup.webContents.on("did-navigate", () => zeigeHost(popup));
    popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
  const schliesse = () => {
    for (const offen of [...popups, fenster]) if (!offen.isDestroyed()) offen.destroy();
  };
  optionen.geoeffnet?.(fenster);
  void lade(fenster, adresse);
  while (!fenster.isDestroyed()) {
    await warte(TAKT_MS);
    if (fenster.isDestroyed()) break;
    const url = webContents.getURL();
    const offene = [url, ...[...popups].map((popup) => popup.webContents.getURL())];
    if (offene.some(istAbgelehnt)) {
      schliesse();
      return { status: "google-abgelehnt" };
    }
    if (offene.some((u) => /^https?:/.test(u) && !istSchluesselkonto(u) && istGesperrt(u))) {
      schliesse();
      return { status: "gesperrt" };
    }
    const zurueck =
      fremd &&
      popups.size === 0 &&
      !istSchluesselkonto(url) &&
      !gleicheSeite(url, anmeldeseite) &&
      !webContents.isLoadingMainFrame() &&
      !(await lageVon(fenster)).some(({ lage }) => lage?.passwort || lage?.mensch || lage?.code);
    ruhig = zurueck ? ruhig + 1 : 0;
    if (ruhig * TAKT_MS >= SITZUNG_RUHE_MS) break;
  }
  schliesse();
  if (!fremd) return { status: "abgebrochen" };
  await uebertrageCookies(profile.eigenes, profile.ziel);
  for (const pruefen of new Set([adresse, anmeldeseite ?? adresse])) {
    const sitzung = { pruefen, anmeldeseite };
    const [mit, ohne] = await Promise.all([
      pruefeSitzung(profile.ziel, sitzung),
      pruefeSitzung(profile.leer, sitzung),
    ]);
    if (mit === "angemeldet" && ohne === "sitzung-abgelaufen")
      return { status: "gemerkt", sitzung };
  }
  return { status: "nicht-bestaetigt" };
};
