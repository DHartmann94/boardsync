# BoardSync

BoardSync ist eine webbasierte Kanban-Anwendung, mit der Teams Projekte und Aufgaben organisieren und deren Fortschritt verfolgen können. Die Anwendung basiert auf Angular und verwendet Firebase für Anmeldung und Datenspeicherung.

## Funktionen

- Projekte erstellen, bearbeiten, Mitgliedern zuweisen und abschließen
- Aufgaben projektbezogen anlegen und verwalten
- Aufgaben nach Status auf einem Kanban-Board anzeigen und per Drag-and-drop verschieben
- Aufgaben mit Fälligkeitsdatum, Priorität, Kategorie, Zuständigkeiten und Unteraufgaben versehen
- Projekte und Aufgaben durchsuchen sowie Detailinformationen bearbeiten
- Konten mit E-Mail und Passwort erstellen und anmelden; Anmeldung über Google
- E-Mail bestätigen und Passwort zurücksetzen
- Deutsche und englische Übersetzungsdateien (Deutsch ist die Standardsprache)

## Voraussetzungen

- Node.js **20.19 oder neuer** (alternativ Node.js 22.12 oder Node.js 24 oder neuer)
- npm **12.0.2**, wie in `package.json` als Paketmanager festgelegt
- Ein Firebase-Projekt mit aktivierter **Authentication** und **Cloud Firestore**

Versionen prüfen:

```bash
node --version
npm --version
```

## Installation und Start

Repository klonen und in das Projektverzeichnis wechseln:

```bash
git clone https://github.com/DHartmann94/boardsync.git
cd boardsync
```

Im Projektverzeichnis die Abhängigkeiten installieren:

```bash
npm ci
```

Die lokale Entwicklungsanwendung starten:

```bash
npm start
```

Anschließend [http://localhost:4200](http://localhost:4200) im Browser öffnen. Änderungen am Quellcode werden während der Entwicklung automatisch neu geladen.

## Firebase konfigurieren

Die Firebase-Konfiguration liegt in `src/environments/environment.ts`. Es wird **keine `.env`-Datei** verwendet. Ersetze die Werte des vorhandenen `firebaseConfig`-Objekts durch die Konfiguration deines Firebase-Projekts aus der Firebase Console:

```ts
export const firebaseConfig = {
  apiKey: 'DEIN_API_KEY',
  authDomain: 'DEIN_PROJEKT.firebaseapp.com',
  projectId: 'DEIN_PROJEKT',
  storageBucket: 'DEIN_PROJEKT.firebasestorage.app',
  messagingSenderId: 'DEINE_SENDER_ID',
  appId: 'DEINE_APP_ID',
};
```

In der Firebase Console müssen außerdem folgende Dienste eingerichtet sein:

1. **Authentication** aktivieren und die Anmeldeverfahren **E-Mail/Passwort** sowie **Google** freischalten.
2. **Cloud Firestore** erstellen.
3. Für die verwendeten Anmeldeverfahren und Daten passende Firebase-Sicherheitsregeln einrichten. Beschränke Datenzugriffe auf berechtigte Benutzer und Projektmitglieder; verlasse dich nicht auf die Client-Konfiguration als Zugriffsschutz.
4. Bei Google-Anmeldung die Entwicklungs- und Produktivdomains in den autorisierten Domains von Firebase Authentication hinterlegen.

Die Firebase-Konfiguration wird in einer Client-Anwendung ausgeliefert und ist kein Ersatz für sichere Firestore-Regeln. Zugangsdaten und private Schlüssel gehören nicht in den Quellcode.

## Befehle

| Befehl | Beschreibung |
| --- | --- |
| `npm start` | Entwicklungsserver starten (`ng serve`) |
| `npm run build` | Produktionsversion erstellen |
| `npm run watch` | Entwicklungsbuild bei Änderungen erstellen |
| `npm test` | Unit-Tests mit Vitest ausführen |
| `npm run docs:jsdoc` | JSDoc-Dokumentation gemäß `jsdoc.json` erstellen |

Der Produktionsbuild wird im Verzeichnis `dist/` abgelegt.

## Verwendete Pakete

Direkte Abhängigkeiten und aufgelöste Versionen gemäß `package-lock.json`:

### Laufzeitabhängigkeiten

| Paket | Version | Zweck |
| --- | --- | --- |
| `@angular/cdk` | 21.2.14 | Angular Component Development Kit |
| `@angular/common` | 21.2.25 | Gemeinsame Angular-Funktionen |
| `@angular/compiler` | 21.2.25 | Angular-Template-Compiler |
| `@angular/core` | 21.2.25 | Angular-Kern |
| `@angular/fire` | 20.1.1 | Angular-Integration für Firebase |
| `@angular/forms` | 21.2.25 | Formularfunktionen |
| `@angular/material` | 21.2.14 | Material-Design-Komponenten |
| `@angular/platform-browser` | 21.2.25 | Browser-Plattform für Angular |
| `@angular/router` | 21.2.25 | Routing |
| `@ngx-translate/core` | 18.1.0 | Übersetzungsfunktionen |
| `@ngx-translate/http-loader` | 18.1.0 | Übersetzungen per HTTP laden |
| `firebase` | 11.10.0 | Firebase JavaScript SDK |
| `rxjs` | 7.8.2 | Reaktive Datenströme |
| `tslib` | 2.8.1 | TypeScript-Laufzeitbibliothek |

### Entwicklungsabhängigkeiten

| Paket | Version | Zweck |
| --- | --- | --- |
| `@angular/build` | 21.2.29 | Angular-Build |
| `@angular/cli` | 21.2.29 | Angular-Kommandozeilenwerkzeuge |
| `@angular/compiler-cli` | 21.2.25 | Angular-Compiler für TypeScript |
| `better-docs` | 2.7.3 | JSDoc-Ausgabeformat |
| `jsdoc` | 4.0.5 | API-Dokumentation erzeugen |
| `jsdom` | 28.1.0 | DOM-Umgebung für Tests |
| `prettier` | 3.9.10 | Codeformatierung |
| `typescript` | 5.9.3 | TypeScript-Compiler |
| `vitest` | 4.1.12 | Test-Runner |

## Projektstruktur

- `src/app/components/` – Seiten und UI-Komponenten
- `src/app/services/` – Authentifizierung, Datenzugriff und Hilfsdienste
- `src/app/models/` – Datenmodelle für Benutzer, Projekte und Aufgaben
- `src/assets/i18n/` – Übersetzungsdateien für Deutsch und Englisch
- `src/environments/environment.ts` – Firebase-Konfiguration

## Tests

Alle Unit-Tests ausführen:

```bash
npm test
```

## Lizenz

Eine Lizenzdatei ist in diesem Repository derzeit nicht vorhanden. Bitte kläre die Nutzungs- und Weitergaberechte mit den Projektverantwortlichen.
