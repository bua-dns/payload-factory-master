# Payload CMS Tester

Isolierte Testinstanz von [Payload CMS](https://payloadcms.com) 3.94.2 mit PostgreSQL. Wir prüfen damit, ob Payload eine Ausweichoption zu Strapi ist.
Grundlage ist der offizielle Starter `create-payload-app -t blank --db postgres`; der unveränderte Stand ist der Commit „Add Payload 3.94.2 blank starter“.

## Aufbau

| Teil | Wo | Dauerhaft gespeichert in |
|---|---|---|
| Anwendung (Next.js + Payload, Dev-Server) | Dienst `payload`, Image `node:22.23.5-alpine` | Code im Repository |
| Datenbank | Dienst `db`, Image `postgres:17.7-alpine` | Docker-Volume `payload-cms-tester_pgdata` |
| Hochgeladene Dateien | `./media` (Bind-Mount, nicht in Git) | Projektordner |
| Datenmodell | `src/collections/*.ts`, `src/payload.config.ts` | Repository |
| Schemaänderungen | `src/migrations/*` | Repository |

Node läuft bewusst im Container: Payload 3.94 verlangt Node `^22.23.5 || ^24.22.3`. So hängt die Instanz nicht von der lokal installierten Node-Version ab.

**Schemaänderungen laufen ausschließlich über Migrationen** (`push: false` in `payload.config.ts`, auch in der Entwicklung). So ist jede Modelländerung im Repository nachvollziehbar und lässt sich auf einer wiederhergestellten Instanz gleich anwenden (Tests 4 und 5).

## Starten

Voraussetzung: Docker Desktop.

```bash
cp .env.example .env          # PAYLOAD_SECRET setzen (Befehl steht in der Datei)
docker compose up -d          # installiert Abhängigkeiten, führt Migrationen aus, startet den Dev-Server
docker compose logs -f payload
```

- Admin-Panel: <http://localhost:3100/admin>. Beim ersten Aufruf das erste Admin-Konto anlegen.
- REST-API: <http://localhost:3100/api/<collection>>, z. B. `/api/media`
- Den Host-Port legt `APP_PORT` in `.env` fest (Standard: 3100).
- PostgreSQL vom Host: `localhost:5433`, Benutzer, Passwort und Datenbank jeweils `payload`

Der erste Start dauert einige Minuten, weil `pnpm install` über den Windows-Bind-Mount langsam ist. `node_modules` und `.next` liegen deshalb in eigenen Docker-Volumes.

Stoppen: `docker compose down`. Daten und Medien bleiben dabei erhalten. `docker compose down -v` **löscht die Datenbank**.

## Modell ändern (Migrationen)

```bash
# 1. Collection in src/collections/ anlegen oder ändern, in payload.config.ts eintragen
# 2. Migration erzeugen und prüfen
docker compose exec payload pnpm payload migrate:create <name>
# 3. anwenden
docker compose exec payload pnpm payload migrate
docker compose exec payload pnpm payload migrate:status
# 4. Typen und Import-Map aktualisieren
docker compose exec payload pnpm generate:types
docker compose exec payload pnpm generate:importmap
```

Collection-Änderung und Migration gehören in denselben Commit.

## Modelle aus Beispieldaten ableiten (`model-cli`)

`tools/model-cli` leitet aus Beispiel-JSON eine Payload-Collection ab und importiert die Datensätze. Ein Datensatz liegt als JSON-Datei unter `data/<slug>/` (ein Objekt oder eine Liste von Objekten); der Ordnername wird zum Collection-Slug.

Einmalig auf dem Host (Node ≥ 20, Docker läuft): `pnpm --dir tools/model-cli install`.

```bash
pnpm model            # im Terminal: Menü (Pfeiltasten, Enter übernimmt den Vorschlag)
pnpm model status     # Stand aller Datensätze als JSON
```

| Schritt | Befehl | Ergebnis |
|---|---|---|
| 1 Entwurf | `pnpm model infer ships` | `models/ships.draft.json`: Felder aus allen Beispielen abgeleitet, `importKey` vorgeschlagen |
| 2 Prüfen | `pnpm model accept ships` | kopiert den Entwurf einmalig nach `models/ships.model.json`. **Diese Datei wird geprüft und von Hand angepasst** (Feldtypen, `required`, `importKey`). |
| 3 Erzeugen | `pnpm model generate` | `src/collections/generated/*.ts` (nicht von Hand ändern) |
| 4 Migrieren | `pnpm model migrate --name ships` | Migration erzeugen und anwenden, Typen und Import-Map neu erzeugen (im Container) |
| 5 Import | `pnpm model import ships [--dry-run]` | Upsert über `importKey`: neu, geändert oder unverändert. Eine Wiederholung schreibt nichts. |

- Kommen neue Beispiele dazu: `infer` erneuern, mit `pnpm model compare ships` die Unterschiede zum geprüften Modell ansehen und von Hand übernehmen (oder `accept --force`, das die Prüfung verwirft).
- Gruppen (`group`) statt eigener Collections, keine Payload-Lokalisierung: `label.en`/`label.de` sind normale Felder.
- Jede Collection erhält ein Feld `import_key` (eindeutig, Titel im Admin-Panel), das der Import aus dem `importKey`-Pfad füllt. Payload erlaubt keinen verschachtelten Titel.
- Teilfelder mit dem Namen `id` heißen `source_id`. Payload legt für ein `id` in einer Gruppe keine Spalte an und verwirft den Wert stillschweigend.
- Der Import entfernt Leerraum am Anfang und Ende, fasst mehrfachen Leerraum zusammen und speichert leere Zeichenketten als leer (`null`). Er schreibt nur die Felder des Modells.
- Nach einer Modelländerung braucht der laufende Dev-Server einen Neustart (`docker compose restart payload`), damit die REST-Route der neuen Collection erscheint.
- Tests: `pnpm --dir tools/model-cli test`.

## Sicherung und Wiederherstellung (Grundlage für Test 5)

```bash
mkdir -p backups
docker compose exec -T db pg_dump -U payload -Fc payload > backups/payload.dump
# zusätzlich den Ordner ./media sichern
```

Wiederherstellung auf einer frischen Instanz: Repository klonen, `.env` anlegen, `./media` zurückkopieren und dann:

```bash
docker compose up -d db
docker compose exec -T db pg_restore -U payload -d payload --clean --if-exists < backups/payload.dump
docker compose up -d payload
```

`backups/` steht in `.gitignore`.

## Testplan

Die Testfälle stehen in `_INTERN/tasks/Payload-CMS-Testplan.md`. Dieser Ordner ist lokal und nicht in Git.
