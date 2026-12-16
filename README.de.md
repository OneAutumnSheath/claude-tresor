# Tresor: Secrets für Claude Code

[English](README.md) | **Deutsch**

Claude braucht für viele Aufgaben ein Passwort, einen API-Token oder einen SSH-Schlüssel. Wer ihn in den Chat schreibt, hat ihn danach im Verlauf stehen. Tresor löst das: Du gibst den Wert einmal in einem Panel neben dem Chat ein, er wird verschlüsselt auf deinem Rechner gespeichert. Claude kennt nur Name und Beschreibung und kann das Secret trotzdem in Befehlen verwenden.

- **Eingabe im Panel:** Der Wert geht nicht durch den Chat und nicht an das Modell.
- **Freigabe vor jeder Nutzung:** Du siehst, welches Secret wofür, an welche Adresse und mit welchem Befehl verwendet wird.
- **Geschwärzte Ausgaben:** Taucht der Wert in einer Ausgabe auf, ersetzt Tresor ihn durch den Namen.
- **Keine Cloud, keine npm-Pakete:** Speicherung und Verschlüsselung laufen lokal.

Läuft in Claude Code für VS Code und in der Claude-Desktop-App (Code-Tab).

**Voraussetzungen:** Windows, macOS oder Linux, Claude Code 2.1.345 oder neuer, Node.js im PATH. Unter Windows für Bash-Befehle zusätzlich Git for Windows. Unter Linux `secret-tool` installieren (Paket `libsecret-tools` bei Debian und Ubuntu), damit der Schlüssel in den Schlüsselbund kommt.

## Einrichten

Im Terminal:

```
claude plugin marketplace add OneAutumnSheath/claude-tresor
claude plugin install tresor@oneautumnsheath --scope user
```

Oder in einer Claude-Sitzung im Terminal in einem Schritt:

```
/plugin install tresor --marketplace OneAutumnSheath/claude-tresor
```

Oder in VS Code `/plugins` eingeben, unter Marketplaces `OneAutumnSheath/claude-tresor` hinzufügen und `tresor` mit "Install for you" installieren.

Danach VS Code neu laden (`Strg+Umschalt+P`, unter macOS `Cmd+Umschalt+P`, "Developer: Reload Window") und die Desktop-App neu starten. Beide nutzen dieselbe Installation.

### "Plugin couldn't be added" oder "failed to load"?

Meist ist Claude zu alt. Im Terminal `claude update` ausführen, die VS-Code-Erweiterung und die Desktop-App aktualisieren, alles neu starten und noch einmal installieren. Tresor braucht Claude Code 2.1.345 oder neuer, `claude --version` zeigt deine Version. Die Desktop-App bringt ihr eigenes Claude Code mit, dort hilft `claude update` nicht: Aktualisiere die App selbst.

## Aktualisieren

```
claude plugin marketplace update oneautumnsheath
claude plugin update tresor@oneautumnsheath
```

Danach VS Code neu laden und die Desktop-App neu starten. Hinterlegte Secrets bleiben erhalten.

## Benutzen

- **Hinterlegen:** `/tresor` oder `/tresor KUNDE_API_TOKEN`. Claude öffnet das Panel auch selbst, wenn ein Secret fehlt.
- **Nutzen:** Einfach die Aufgabe nennen, zum Beispiel "Frag mit KUNDE_API_TOKEN die Rechnungen ab". Vor jeder Nutzung geht ein Freigabe-Panel auf: welches Secret, wofür, an welche Adresse, welcher Befehl. Kann das Panel nicht aufgehen, fragt Claude mit seiner eingebauten Abfrage.
- **Löschen:** Claude darum bitten.

## Wie es geschützt ist

- Werte liegen verschlüsselt im Ordner `~/.claude-tresor` (`~` ist dein Benutzerordner), lesbar nur mit deinem Benutzerkonto auf diesem Rechner. Sie werden nicht synchronisiert. Das Original gehört weiter in den Passwortmanager.
- Befehle bekommen das Secret als Umgebungsvariable. Taucht der Wert in der Ausgabe auf, wird er geschwärzt, auch als Base64, Hex oder URL-kodiert.
- Claudes Datei- und Shell-Werkzeuge sind für den Tresor-Ordner gesperrt.

| System | Verschlüsselung | Wo der Schlüssel liegt |
|---|---|---|
| Windows | DPAPI | an dein Windows-Konto gebunden |
| macOS | AES-256-GCM | macOS-Schlüsselbund |
| Linux mit Schlüsselbund (GNOME, KDE) | AES-256-GCM | Secret Service |
| Linux ohne, etwa Server | AES-256-GCM | in einer Datei, die nur dein Benutzer lesen darf; das Panel weist darauf hin |

Im letzten Fall kann jeder, der den ganzen Tresor-Ordner kopiert, ihn entschlüsseln. Das ist vergleichbar mit einem SSH-Schlüssel ohne Passwort.

## Grenzen

- Beim Eintippen ist der Wert sichtbar. Claudes Eingabefeld kann ihn nicht verdecken.
- Ein freigegebener Befehl kann mit dem Secret alles tun, auch es verschicken. Deshalb vor dem Bestätigen lesen.
- Schwärzung und Ordnersperre schützen vor Versehen, nicht vor Absicht. Programme, die unter deinem Benutzerkonto laufen, könnten den Tresor entschlüsseln.

## Entwickeln

```
cd plugins/tresor
node tests/server.mjs
claude plugin test .
claude plugin validate .
```

`tests/server.mjs` prüft Verschlüsselung, Ausführung und Schwärzung in einem Wegwerf-Ordner, `claude plugin test` die Panels.

Claude startet immer eine installierte Kopie. Eine Änderung kommt erst an, wenn die Versionsnummer in `plugins/tresor/.claude-plugin/plugin.json` und `plugins/tresor/server/index.mjs` erhöht und das Plugin aktualisiert ist.

| Pfad | Inhalt |
|---|---|
| `plugins/tresor/hooks/register.tsx` | Panels für Eingabe und Freigabe, Sperre des Tresor-Ordners |
| `plugins/tresor/server/` | Verschlüsselung, Ablage, Ausführung, Schwärzung |
| `plugins/tresor/skills/` | Anleitung für Claude |

## Lizenz

[PolyForm Noncommercial 1.0.0](LICENSE.md). Kurz gesagt (verbindlich ist der englische Lizenztext):

- **Erlaubt:** private und andere nicht kommerzielle Nutzung, Ändern und Weitergeben.
- **Nicht erlaubt:** kommerzielle Nutzung, zum Beispiel es zu verkaufen oder ein Verkaufsprodukt darauf aufzubauen.
- **Namensnennung Pflicht:** Wer es weitergibt, ob geändert oder nicht, muss die Lizenz und diese Zeile mitgeben:

> Required Notice: Copyright (c) 2026 Peter Stritzke / OneAutumnSheath (https://github.com/OneAutumnSheath/claude-tresor)

Für kommerzielle Nutzung bitte vorher bei mir anfragen.
