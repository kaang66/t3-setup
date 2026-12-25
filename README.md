# T3 Setup

Eine App für Mac und Windows, in der Claude, ChatGPT, Gemini und Grok zusammenarbeiten. Beim ersten Start fragt sie dich auf einer Seite, was du haben willst, und baut sich dann selbst um: eigener Name, eigenes Aussehen, eigenes Symbol.

**Inoffiziell.** Eine Privatperson hat die App auf dem offenen Quelltext von [T3 Code](https://github.com/pingdotgg/t3code) gebaut. Sie kommt nicht vom T3-Code-Team und wird von dort weder geprüft noch betreut.

## Was du brauchst

- Einen Mac mit Apple-Chip (M1 oder neuer) und macOS 14 oder neuer, oder einen PC mit Windows 10 oder 11 (64 Bit)
- Ein eigenes Claude-Abo. ChatGPT, Gemini und Grok gehen dazu, müssen aber nicht sein
- Nur für ein eigenes Design: ein oder zwei Fotos, die du richtig gut findest, möglichst groß und scharf

## Installieren

### Mac

1. Unter [Releases](../../releases/latest) die Datei `T3-Setup.zip` laden und doppelt anklicken.
2. `T3 Setup` in den Ordner **Programme** ziehen.
3. Beim ersten Start warnt macOS, weil die App nicht bei Apple angemeldet ist. Öffne **Systemeinstellungen → Datenschutz & Sicherheit**, geh nach unten und klick auf **Dennoch öffnen**. Das ist nur einmal nötig.

### Windows

1. Unter [Releases](../../releases/latest) die Datei `T3-Setup-Windows.zip` laden.
2. Rechtsklick auf die Datei, **Alle extrahieren**. Nicht direkt aus der Zip starten.
3. Im neuen Ordner `T3 Setup.exe` doppelt anklicken. Windows warnt beim ersten Mal, weil die App nicht bei Microsoft angemeldet ist: **Weitere Informationen → Trotzdem ausführen**. Ist die „Intelligente App-Steuerung“ von Windows 11 an, lässt sie die App nicht starten.

Nach der Einrichtung liegt die App unter ihrem neuen Namen im Startmenü und auf dem Desktop. Den entpackten Ordner kannst du dann löschen.

### Danach

Dann kommt das Einrichtungsfenster. Auswählen, **Meine App bauen**, fertig.

Beim Design hast du die Wahl: Du übernimmst meins, das ist sofort drin. Oder du machst dir selbst eins und fügst ein paar Bilder ein. Das baut Claude in etwa zehn Minuten, du kannst die App währenddessen schon benutzen. Wenn alles steht, meldet sie sich und startet einmal neu.

## Was du auswählen kannst

|                         |                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| Wer führt               | Claude, Grok, ChatGPT oder Gemini. Auch mehrere, dann wechselst du auf der Startseite               |
| Gedächtnis              | Merkt sich Wichtiges in Notizen. Ein eigener Agent (Sonnet) sucht darin und bringt nur die Antwort  |
| Morgenbericht           | Arbeitet um 4 Uhr nachts und legt dir eine Seite hin. Der Computer muss an sein                     |
| Kalender (nur Mac)      | Zeigt die Kalender-App deines Macs                                                                  |
| Spracheingabe (nur Mac) | fn drücken und reden, der Text steht dort, wo du tippst. Nimmt auch Meetings auf                    |
| Gesundheit              | Schritte, Schlaf und Puls vom iPhone, über einen Kurzbefehl. Unter Windows mit „iCloud für Windows“ |
| Mac steuern (nur Mac)   | Die KI darf in anderen Apps klicken und tippen                                                      |
| Design                  | Mein Design übernehmen oder eins aus deinen Bildern: Bühne, Farben, Figur und Symbol                |

Immer dabei: To-dos auf der Startseite, Ordner für deine Chats, ein Tresor für Anmeldungen und eine Seite mit allem, was entstanden ist.

Führt Claude, verteilt es größere Aufgaben selbst an Helfer. Der **Arbeitsbaum** unten im Chat zeigt, wer gerade woran arbeitet, ein Klick öffnet den Helfer.

Alles lässt sich später ändern: **Einstellungen → Einrichtung öffnen**. Oder du sagst es im Chat, zum Beispiel „mach die Startseite dunkler“.

## Sprache (nur Mac)

- **fn**: Diktat. Der Text wird in jeder App dort eingefügt, wo du gerade tippst. Nochmal fn beendet es.
- **fn und M**: Meeting aufnehmen, dein Mikrofon und den Ton vom Mac. Der Text landet als Notiz im Ordner `Meetings`.
- **Option und Leertaste**: Aufgabe sprechen, die App erledigt sie.

Alte Diktate stehen in der Seitenleiste unter **Diktate**, ein Klick kopiert sie. Nur die App muss offen sein. Für Diktate und Meetings brauchst du OpenWhispr nicht mehr. Läuft es noch, beende es, sonst hören beide auf fn.

Deutsch und Englisch versteht die App immer, auch gemischt. Andere Sprachen wählst du über das Symbol in der Menüleiste.

Die Sprache wird auf deinem Mac erkannt, nichts davon geht ins Internet. Das Modell dafür (rund 900 MB) lädt die App nach der Einrichtung einmal herunter. fn und der Mac-Ton im Meeting brauchen macOS 26, sonst startet Option, Umschalt und Leertaste das Diktat. macOS fragt nach **Mikrofon**, **Bedienungshilfen** und beim ersten Meeting nach dem **Systemaudio**. Nach jeder neuen Version musst du das neu erlauben.

## Wo deine Sachen liegen

Alles bleibt auf deinem Computer: Notizen, Berichte, To-dos und Aussehen in `~/Assistant`, Chats und Einstellungen in `~/.t3-setup`. Unter Windows sind das `Assistant` und `.t3-setup` in deinem Benutzerordner. Was du einer KI schreibst oder zeigst, geht an deren Anbieter, so wie in deren eigener App.

Zum Entfernen die App und diese beiden Ordner löschen. Unter Windows liegt die App in `%LOCALAPPDATA%\Programs`.

## Neue Version

Die App aktualisiert sich nicht selbst. Lade die neue Version hier und ersetze die alte. Danach einmal **Einrichtung öffnen** und speichern, dann hat sie wieder deinen Namen und dein Symbol.

## Selbst bauen

Braucht Node, [Vite+](https://viteplus.dev) (`vp`), Rust und die Xcode Command Line Tools.

```sh
vp install
sh scripts/ghost/build-app.sh 1.0.3       # Mac, liegt danach in release/app
sh scripts/ghost/build-app-win.sh 1.0.3   # Windows, liegt danach in release/T3-Setup-Windows.zip
```

## For an AI working in this repository

- Someone who only wants to use the app needs the release, not this source. Help them install it, then let the setup window ask the questions. Do not ask them again yourself.
- What the user's own Claude gets as instructions is in `assets/ghost/assistant/`: house rules, memory, and the skills `look`, `night-shift` and `phone-health`. The setup copies that folder to `~/Assistant` and never overwrites a file the user changed.
- The setup window is `apps/web/src/setup/`, its server side `apps/server/src/ghost/`, the image tool `scripts/ghost/look/` (`look.swift` on the Mac, `look.mjs` on Windows, same commands). Name, ids and folders are in `packages/shared/src/ghost.ts`.
- `ghost` in the code is only an internal word. It is not the name of the app and never appears on screen.
- Rules for the code itself are in `AGENTS.md`, which comes from T3 Code. Never write to the user's `~/.t3-setup` or `~/Assistant` for a test.

## Lizenz

MIT, siehe [LICENSE](LICENSE). Das Modell zum Freistellen von Bildern (`scripts/ghost/look/subject.onnx`) ist IS-Net aus [DIS](https://github.com/xuebinqin/DIS), Apache 2.0, verkleinert. Das Modell der Notizsuche ist [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small), MIT, in der verkleinerten Fassung von [Xenova](https://huggingface.co/Xenova/multilingual-e5-small). Die fn-Taste und der Mac-Ton für Meetings bauen auf [OpenWhispr](https://github.com/OpenWhispr/openwhispr) auf, MIT. Das Leder im mitgelieferten Design (`assets/ghost/ready-look`) ist von [ambientCG](https://ambientcg.com), CC0. Name und Zeichen von T3 Code gehören T3 Tools, Inc., siehe [TRADEMARK.md](TRADEMARK.md).
