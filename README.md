# Yatzy zu zweit

Yatzy für zwei Personen auf zwei Handys, mit skandinavischen Regeln. Die Seite ist eine einzige HTML-Datei. Ein kleiner eigener Server bei Cloudflare synchronisiert die Züge live zwischen den Geräten und schickt die Benachrichtigungen. Gehostet wird über GitHub Pages, beides kostenlos.

## Dateien

| Datei | Wozu |
|---|---|
| `index.html` | Die Seite: Darstellung, Ton, Verbindung zum Server. Oben im Skript stehen `SERVER_URL` und `VERSION`. |
| `game.js` | Die Spielregeln: Punkte, Würfeln, Eintragen, Rückgängig, Statistik. |
| `qr.js` | QR-Codes zeichnen und lesen, für das Spiel auf zwei Handys ohne Internet. Ohne fremde Bibliothek. |
| `sw.js` | Speichert die Seite auf dem Handy, damit sie auch ohne Internet startet. |
| `server/` | Der Server auf Cloudflare: ein Durable Object pro Tisch und eines pro persönlichem Code, dazu die Benachrichtigungen. |
| `tests/` | Tests für Spielregeln, Server und Benachrichtigungen. `server-live.test.mjs` läuft nur mit `SERVER_URL`, `browser.test.mjs` nur mit `BROWSER`. |
| `.github/workflows/test.yml` | Lässt bei jedem Pull Request alle Tests auf GitHub laufen. |
| `README.md` | Diese Anleitung. |
| `manifest.webmanifest`, `icon.svg`, `*.png` | Name und Icon für den Home-Bildschirm. |
| `fonts/` | Die beiden Schriften (Familjen Grotesk, Kalam) mit ihren Lizenzen, damit nichts von Google Fonts geladen wird. |

## 1. Server bei Cloudflare einrichten (etwa 10 Minuten)

Du brauchst ein kostenloses Konto bei <https://dash.cloudflare.com> und Node.js (Version 22.19 oder neuer).

1. Öffne im Cloudflare-Dashboard einmal **Compute (Workers) › Workers & Pages**. Dabei bekommt dein Konto eine Adresse wie `<name>.workers.dev`.
2. Melde dich im Terminal an und lade den Server hoch:

   ```bash
   cd server
   npm install
   npx wrangler login
   npx wrangler deploy
   ```

   Am Schluss steht die Adresse des Servers, zum Beispiel `https://yatzy.<name>.workers.dev`. Trage sie in `index.html` bei `SERVER_URL` ein.
3. Für Benachrichtigungen braucht der Server ein Schlüsselpaar (VAPID). Der öffentliche Schlüssel steht in `server/wrangler.toml` und in `index.html` (`VAPID_PUBLIC`). Den privaten Schlüssel gibst du nur Cloudflare, er gehört nicht ins Repository:

   ```bash
   npx wrangler secret put VAPID_PRIVATE_JWK < vapid-private.jwk.json
   ```

4. Ändert sich etwas in `server/`, lädst du es mit `npm --prefix server run deploy` neu hoch.

Der Gratis-Tarif von Cloudflare reicht locker: 100'000 Anfragen pro Tag, ein Spiel braucht ein paar hundert.

## 2. Auf GitHub Pages veröffentlichen

1. Lade die Dateien in dein Repository auf den Branch `main`.
2. Öffne im Repository **Settings › Pages**.
   - Source: **Deploy from a branch**
   - Branch: `main`, Ordner `/ (root)`, dann **Save**
3. Nach etwa einer Minute ist das Spiel live unter `https://<dein-github-name>.github.io/<repo-name>/`.

Mit einem kostenlosen GitHub-Konto muss das Repository für Pages öffentlich sein. Euer Spielstand ist trotzdem nicht öffentlich, er liegt auf dem Server bei Cloudflare.

## 3. Spielen

1. Öffne die Seite auf deinem iPhone. Die Adresse bekommt automatisch einen Raum-Code, zum Beispiel `…/#raum-k3x9q2mf7a1b`. Das ist euer Tisch.
2. Gib deinen Namen ein und tippe auf **Platz nehmen**.
3. Tippe auf **Link senden** und schick den Link per iMessage oder WhatsApp.
4. Die zweite Person öffnet den Link und nimmt Platz. Damit startet das Spiel, wer den Tisch eröffnet hat, beginnt.

**Revanche** startet das nächste Spiel sofort, abwechselnd beginnt die andere Person. Deinen Namen änderst du jederzeit, indem du oben auf ihn tippst.

**Eigene Botschaften** gelten immer nur für einen Tisch: Das 💌 neben dem Tisch im Menü öffnet seine Liste, eine Botschaft pro Zeile (höchstens 60 zu 140 Zeichen). Trägt die andere Person etwas ein, erscheint manchmal eine davon. Beginnt eine Zeile mit «Yatzy:», «Gestrichen:», «Super:», «Gut:», «Mittel:», «Paar:», «Strasse:» oder «Full House:», kommt sie nur, wenn das passt; das Wort selbst wird nicht angezeigt. Die App bringt keine eigenen Sprüche mit. Kommt eine an, siehst du eine kurze Meldung; die letzten fünf stehen unter der Liste. Die Listen liegen auf dem Server beim Tisch, nicht in diesem Repository. «Plätze freigeben» löscht sie, 30 Tage lang lassen sie sich mit allem anderen zurückholen.

**Tipp:** Füge die Seite in Safari über **Teilen › Zum Home-Bildschirm** hinzu. Dann öffnet sie sich wie eine App.

**Neues Handy oder Home-Bildschirm-App:** Die Seite erkennt dich am Gerät. Öffnest du den Raum-Link auf einem anderen Gerät, kannst du mit **Ich bin …** deinen Platz dorthin holen. Yatzy fragt zuerst nach, und das bisherige Handy zeigt, was passiert ist. Das gilt auch für die App auf dem Home-Bildschirm, denn iOS gibt ihr einen eigenen Speicher.

## 4. Ohne Internet spielen

Im Zug, im Flugzeug oder in der Hütte: Im Menü unter «Ohne Internet spielen» stehen drei Arten. Welche zu euch passt, zeigt dort «So funktioniert es» mit Bildern und den einzelnen Schritten. Euer Online-Spiel bleibt dabei unverändert.

| Art | So geht es | Adresse |
|---|---|---|
| **Ein Handy, weitergeben** | Ihr würfelt beide auf demselben Handy und gebt es nach jedem Zug weiter. | `…/#handy` |
| **Zwei Handys mit QR-Code** | Jede Person spielt ihre Spalte auf dem eigenen Handy, im eigenen Tempo. | `…/#qr` |
| **Echte Würfel** | Ihr würfelt am Tisch, das Handy ist nur der Spielblock. | `…/#papier` |

**Vorher einmal mit Internet öffnen:** Jedes Handy braucht die App und die Namen eurer Tische im Speicher. Das geschieht von selbst, sobald du Yatzy mit Internet öffnest.

**Wer spielt?** Zuerst wählst du einen eurer Tische. Seine Namen und Farben gelten auch hier, und fertige Spiele kommen in seine Statistik. Mit «Andere Namen …» spielt ihr mit jemandem ohne Tisch; dieses Spiel bleibt nur auf dem Handy. Pro Tisch und Art merkt sich das Handy ein angefangenes Spiel. Über «Wer spielt?» im Menü wechselst du dazwischen.

**Zwei Handys mit QR-Code:**

1. Eine Person wählt den Tisch. Ihr Handy zeigt einen QR-Code.
2. Die andere tippt auf **Code scannen** und hält ihr Handy darauf. Sie muss den Tisch nicht selbst in der Liste haben. Zeigt ihr Handy schon einen eigenen Code, geht es dort mit **Stattdessen Code scannen**.
3. Jede Person würfelt und trägt ein, ohne zu warten. Wollt ihr wissen, wie es steht, zeigt der runde Code-Knopf neben «Würfeln» deinen Stand. Scannt euch gegenseitig.
4. Sind alle Felder voll, scannt ihr nochmals. Dann zeigen beide Handys, wer gewonnen hat. **Revanche** geht ohne neuen Code weiter.

Geht die Kamera nicht, tippe auf **Foto machen** und fotografiere den Code. Am Schluss kannst du die Punkte der anderen Person auch eintippen. Von so einem Spiel ist nur das Total bekannt, es zählt deshalb nicht bei «Bonus geschafft» und «Gestrichen pro Spiel».

**Wieder online:** Ihr könnt beliebig viele Spiele nacheinander spielen, auch an verschiedenen Tischen. Fertige Spiele warten auf dem Handy und gehen von selbst an den Server, sobald Yatzy offen ist und Internet hat. Jedes Spiel zählt einmal, auch wenn beide Handys es senden. Angefangene Spiele bleiben auf dem Handy.

## Gut zu wissen

- **Menü:** Oben rechts öffnet «☰ Menü» alles, was du tun oder einstellen kannst. Auf der ersten Seite stehen Statistik, Neues Spiel, dein Name, die Wahl des Spielblocks, Ton und Benachrichtigungen. Einen Tipp weiter sind «Tische verwalten» (alle Tische, Neuer Tisch, Tisch per Link öffnen, persönlicher Code, Link teilen, Plätze freigeben), «Ohne Internet spielen» (ein Handy, zwei Handys, echte Würfel) und die Spielregeln. Ganz unten steht die Version. Ein roter Punkt am Menü zeigt, dass dort etwas auf dich wartet, zum Beispiel Benachrichtigungen, die noch nicht eingeschaltet sind.
- **Zwei Spielblöcke:** Im Menü unter «Spielblock» wählst du «Klassisch» oder «Alles auf einen Blick». Das gilt nur für dieses Handy, jede Person wählt selbst, auch mitten im Spiel. Ein neues Handy beginnt mit «Alles auf einen Blick». Bei «Alles auf einen Blick» passen alle Felder auf einen Bildschirm, oben steht der Punktestand, unten liegen die Würfel beim Daumen. Deine Punkte stehen gross auf Weiss, die der anderen Person kleiner auf einer grauen Spalte, oben auf einer grauen Zeile. Die Namen über den Feldern zeigen, welche Seite wem gehört, auch wenn noch nichts eingetragen ist. Auf einem Handy, das ihr weitergebt, gehören die grossen Zahlen der Person, die dran ist; mit echten Würfeln sind beide gleich gross. Im oberen Teil sind Felder mit mindestens drei gleichen Würfeln kräftig golden. Daneben steht, ob du für den Bonus im Plan bist (drei gleiche pro Zahl ergeben genau 63). Ist der Bildschirm zu niedrig, scrollt der Block zwischen Punktestand und Würfeln.
- **Echte Würfel:** Tippt auf ein Feld und wählt die Punkte. Angeboten werden nur Werte, die mit fünf Würfeln möglich sind. Eingetragenes kannst du antippen und ändern oder leeren, auch nach dem Spiel; der Eintrag in der Statistik wird dann ersetzt. Der Bildschirm bleibt an. Zurück an euren Online-Tisch kommst du über das Menü, mit «Zurück zum Online-Tisch».
- **Link in der App öffnen:** Ein Link aus einer Nachricht öffnet sich auf dem iPhone immer in Safari, nicht in der App auf dem Home-Bildschirm. Kopiere ihn (in Safari zeigt die Einladung unter «Du hast Yatzy schon als App?», wie es geht) und setze ihn in der App unter «☰ Menü › Tische verwalten › Tisch per Link öffnen» ein. Die ganze Nachricht darf mit, Yatzy findet den Tisch darin.
- **Tisch wechseln:** Kennt das Handy mehrere Tische, steht neben dem Menü ein Tisch-Knopf. Er öffnet die Liste mit dem Stand an jedem Tisch (deine Punkte zuerst). Ein goldener Punkt heisst: An einem anderen Tisch bist du dran, oder jemand will dort eine Revanche. Dafür schaut Yatzy etwa einmal pro Minute nach, solange es offen ist.
- **Beim Öffnen:** Läuft am zuletzt benutzten Tisch ein Spiel, geht es dort weiter. Sonst fragt Yatzy bei mehreren Tischen «An welchen Tisch?», auch nach einer Pause von mehr als einer Stunde. Links und Benachrichtigungen öffnen immer direkt ihren Tisch.
- **Meine Tische:** Im Menü unter «Tische verwalten» stehen alle Tische, die das Handy geöffnet hat, mit wer gegen wen spielt, Spielstand, Siegen und Datum. Antippen öffnet den Tisch. Mit einem persönlichen Code wird die Liste zusätzlich auf dem Server gesichert. Gibst du denselben Code auf einem anderen Handy ein, oder nachdem die App gelöscht wurde, sind alle Tische wieder da. Wer den Code kennt, sieht alle deine Tische: Am sichersten ist ein Vorschlag von Yatzy («Sicheren Code vorschlagen»). Damit niemand Codes durchprobieren kann, nimmt der Server pro Internetanschluss höchstens 10 neue oder unbekannte Codes am Tag an.
- **Tisch entfernen:** «Bearbeiten» über der Liste zeigt neben jedem Tisch ein rotes Minus. Entfernt wird der Tisch nur aus deiner Liste (und aus der deines persönlichen Codes), am Tisch selbst ändert sich nichts. Benachrichtigungen von dort kommen nicht mehr. «Rückgängig» geht acht Sekunden lang, danach kommst du mit dem Link zurück. Den Tisch, an dem du gerade bist, kannst du nicht entfernen.
- **Plätze freigeben:** Leert den Tisch: laufendes Spiel, Siege, Statistik und eigene Botschaften. 30 Tage lang bietet der leere Tisch «Alles zurückholen» an, danach löscht der Server die Kopie.
- **Benachrichtigungen:** Im Menü unter «Einstellungen» schaltest du sie einmal pro Handy ein, dann gelten sie für alle Tische. «Test senden» schickt eine Probe. Du bekommst eine Nachricht, wenn du dran bist, wenn das Spiel fertig ist, wenn jemand eine Revanche will oder mitten im Spiel neu beginnt und wenn dir jemand ein Emoji oder eine kurze Antwort schickt, aber nicht, solange die App bei dir offen ist, und nie über etwas, das du selbst gemacht hast. Antippen öffnet den Tisch, zu dem sie gehört. Das iPhone sagt der App nicht immer, dass du eine angetippt hast; dann schaut Yatzy beim Öffnen selbst nach, welche nicht mehr angezeigt wird. Fehlen mehrere, fragt es, an welchen Tisch du möchtest. Auf dem iPhone geht das nur in der App auf dem Home-Bildschirm (iOS 16.4 oder neuer).
- **Reaktionen:** Der runde 😊-Knopf neben dem Würfel-Knopf öffnet 21 Emojis (drei Reihen: lieb, Drama, frech) und die kurzen Antworten «Gib mer e Minute ⏳», «Spöter hüt 🌙», «Morn ☀️» und «Bi grad da 🎲». Darunter kannst du eine eigene kurze Nachricht schreiben (höchstens 80 Zeichen); sie erscheint bei der anderen Person als rosa Zettel. Öffnet sie Yatzy erst später, wartet der Zettel auf sie und sagt, wann du ihn geschrieben hast. Antippen schickt sofort und klappt wieder zu. Bei der anderen Person erscheint es in der App oder als Benachrichtigung.
- **Erinnerung:** Bist du seit drei Stunden dran, kommt eine einzige Erinnerung. Nachts zwischen 22 und 8 Uhr wartet sie bis zum Morgen.
- **Würfeln:** Hältst du den Würfel-Knopf gedrückt, schüttelst du die Würfel, beim Loslassen fallen sie. Tippst du während des Wurfs irgendwohin, liegen sie gleich still. Auf die Zahlen hat beides keinen Einfluss.
- **Letzter Zug:** Bist du dran, siehst du bis zum ersten Wurf, was die andere Person gemacht hat: Ihre Würfel liegen noch blass da, und ihr neues Feld ist umrandet.
- **Grüner Punkt:** Neben dem Namen der anderen Person leuchtet ein grüner Punkt, solange sie die App gerade offen hat.
- **Version:** Ganz unten im Menü steht die Version. So siehst du, ob beide Handys die neuste haben.
- **Ohne Internet starten:** Die Seite wird beim ersten Öffnen auf dem Handy gespeichert. Danach startet sie auch ohne Verbindung, am besten über das Icon auf dem Home-Bildschirm.
- **Rückgängig:** Hast du dich vertippt, kannst du deinen letzten Eintrag zurücknehmen, solange die andere Person noch nicht gewürfelt hat. Das gilt auch für den allerletzten Eintrag eines Spiels.
- **Offline:** Hat ein Handy keine Verbindung, erscheint oben ein rotes «Offline». Würfeln, Halten und Eintragen bleiben auf dem Handy gespeichert, auch wenn die App geschlossen wird, und werden gesendet, sobald die Verbindung zurück ist. Das Handy versucht es von selbst immer wieder, spätestens alle 30 Sekunden. Bist du nicht dran und bleibt die Verbindung weg, schlägt Yatzy ein Spiel ohne Internet vor. «Neues Spiel», Plätze und «Rückgängig» gehen erst wieder online.
- **Statistik:** Im Menü, beim klassischen Spielblock auch unten auf der Seite, findest du Siege, höchste, tiefste und durchschnittliche Punkte, Yatzys, die längste Siegesserie, den höchsten Sieg, Siege pro Monat und die letzten Spiele. Seit dem 1.11.2026 wird zu jedem Spiel auch das ganze Spielblatt gespeichert; daraus kommen «Bonus geschafft» und «Gestrichen pro Spiel». Einzeln gespeichert bleiben die letzten 50 Spiele, die älteren zählen als Summen weiter mit. Nach jedem Spiel siehst du gleich euren Stand und wer die letzten zehn Spiele gewonnen hat.
- **Statistik sichern:** Ganz unten bei der Statistik legst du eine Datei ab, zum Beispiel in «Dateien» oder iCloud. Darin stehen eure Namen und die Ergebnisse, aber weder der Link zum Tisch noch die Botschaften. «Sicherung einsetzen» ergänzt an einem Tisch, was dort fehlt. Es löscht nichts und zählt kein Spiel doppelt.
- **Gleichzeitige Aktionen:** «Neues Spiel», Namen, Plätze und «Rückgängig» werden als Transaktion gespeichert, damit kein Handy die Änderung des anderen überschreibt. Würfeln, Halten und Eintragen ändern nur die Felder des aktuellen Zugs und erscheinen sofort.
- **Ton:** Wenn du dran bist, spielt ein kurzer Gong. Auch wenn die zweite Person Platz nimmt und wenn das Spiel vorbei ist, hörst du einen Ton. Im Menü unter «Einstellungen» schaltest du ihn ein oder aus. Damit der Gong zu hören ist, bleibt der Bildschirm während des Spiels an. Ist das iPhone gesperrt oder die Seite im Hintergrund, kommt kein Ton. Beim lautlosen iPhone (Schalter auf stumm) kann der Ton auch ausbleiben.
- **Wer den Raum-Link kennt, kann mitspielen.** Teilt ihn also nur untereinander. Einen neuen, leeren Tisch bekommst du, wenn du die Seite ohne `#raum-…` in einem privaten Safari-Fenster öffnest.
- **Ohne `SERVER_URL` läuft die Seite trotzdem**, dann aber nur auf einem Handy. Ihr gebt es nach jedem Zug weiter.

## Tests

Spielregeln, Server und Benachrichtigungen haben eigene Tests. Sie brauchen nur Node.js, sonst nichts:

```bash
node --test
```

Die Live-Tests prüfen einen laufenden Server, zum Beispiel den lokalen aus `npm --prefix server run dev` (Node.js ab Version 22.19):

```bash
SERVER_URL=http://localhost:8787 node --test tests/server-live.test.mjs
```

Im Browser-Test spielen zwei Personen eine ganze Partie, jede auf ihrem Handy und mit ihrem Spielblock. Er braucht den lokalen Server und [Playwright](https://playwright.dev). WebKit ist der Unterbau von Safari, aber nicht das Safari des iPhones: Benachrichtigungen, Kamera und die App auf dem Home-Bildschirm muss man auf einem echten iPhone prüfen.

```bash
cd tests && npm ci && npx playwright install webkit && cd ..
BROWSER=webkit node --test tests/browser.test.mjs
```

Auf GitHub laufen alle drei bei jedem Pull Request von selbst.
