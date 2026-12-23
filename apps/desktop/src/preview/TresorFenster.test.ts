import * as NodeVM from "node:vm";

import { describe, expect, it } from "vite-plus/test";

import { istAbgelehnt, istGesperrt, LAGE, pruefeAdresse } from "./TresorFenster.ts";

describe("TresorFenster", () => {
  it("still sees the password field after the page shows it as text", () => {
    const feld = (type: string, name: string) => ({
      type,
      name,
      id: "",
      autocomplete: "",
      placeholder: "",
      getClientRects: () => [1],
    });
    const passwort = feld("password", "pw");
    const eingaben = [feld("text", "user"), passwort];
    const seite = NodeVM.createContext({
      getComputedStyle: () => ({ visibility: "visible" }),
      document: { querySelectorAll: (was: string) => (was === "input" ? eingaben : []) },
    });
    expect(NodeVM.runInContext(LAGE, seite)).toMatchObject({ passwort: true, benutzer: true });
    passwort.type = "text";
    expect(NodeVM.runInContext(LAGE, seite)).toMatchObject({ passwort: true, benutzer: true });
    eingaben.length = 0;
    expect(NodeVM.runInContext(LAGE, seite)).toMatchObject({ passwort: false });
  });

  it.each([
    "https://www.paypal.com/signin",
    "https://www.sparkasse.de",
    "https://meine.deutsche-bank.de/login",
    "https://www.volksbank-berlin.de",
    "https://www.ing.de",
    "https://app.n26.com",
    "https://kunden.commerzbank.de",
    "https://passport.alipay.com",
    "https://accounts.google.com",
    "https://appleid.apple.com",
  ])("never stores %s", (adresse) => {
    expect(istGesperrt(adresse)).toBe(true);
  });

  it.each([
    "https://campus.example.org",
    "https://login.example.org/idp",
    "https://login.alibaba.com",
    "https://www.datenbank-training.de",
    "https://www.powerobjekt.de",
  ])("allows %s", (adresse) => {
    expect(istGesperrt(adresse)).toBe(false);
  });

  it("recognises Google refusing this window, and only on Google's own pages", () => {
    const abgelehnt = "accounts.google.com/v3/signin/rejected?rrk=46";
    expect(istAbgelehnt(`https://${abgelehnt}`)).toBe(true);
    expect(istAbgelehnt("https://accounts.google.com/v3/signin/identifier")).toBe(false);
    expect(istAbgelehnt(`https://login.example.test/?weiter=https://${abgelehnt}`)).toBe(false);
  });

  it("accepts encrypted addresses and this machine only", () => {
    expect(pruefeAdresse(" campus.example.org ")).toBe("https://campus.example.org/");
    expect(pruefeAdresse("http://127.0.0.1:8080/a")).toBe("http://127.0.0.1:8080/a");
    for (const adresse of [
      "http://campus.example.org",
      "file:///etc/passwd",
      "https://name:wort@example.com",
      "https://",
    ]) {
      expect(pruefeAdresse(adresse)).toBeNull();
    }
  });
});
