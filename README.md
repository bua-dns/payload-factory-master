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
- PostgreSQL vom Host: `localhost:5433` (`DB_PORT` in `.env`), Benutzer, Passwort und Datenbank jeweils `payload`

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

`tools/model-cli` leitet aus einer beliebigen JSON-Datei unter `data/` (beliebig tief) eine Payload-Collection ab und importiert ihre Datensätze. Ein Objekt ist ein Datensatz, eine Liste enthält einen Datensatz je Eintrag. Die Collection heißt wie der Ordner der Datei (`data/ships/sample-01.json` → `ships`). Liegt die Datei direkt in `data/`, heißt sie wie die Datei (`data/ports.json` → `ports`). Mit `--slug <name>` wählt man eine andere; das Menü fragt bei einer neuen Collection nach. Mehrere Dateien können in dieselbe Collection importiert werden.

Einmalig auf dem Host (Node ≥ 20, Docker läuft): `pnpm --dir tools/model-cli install`.

```bash
pnpm model            # im Terminal: Menü (Datei wählen, Pfeiltasten, Enter übernimmt den Vorschlag)
pnpm model status     # Stand aller Dateien unter data/ als JSON
```

| Schritt | Befehl | Ergebnis |
|---|---|---|
| 1 Entwurf | `pnpm model infer data/ships/sample-01.json` | `models/ships.draft.json`: Felder aus dieser Datei abgeleitet, `importKey` vorgeschlagen |
| 2 Prüfen | `pnpm model accept ships` | kopiert den Entwurf einmalig nach `models/ships.model.json`. **Diese Datei wird geprüft und von Hand angepasst** (Feldtypen, `required`, `importKey`). |
| 3 Erzeugen | `pnpm model generate` | `src/collections/generated/*.ts` (nicht von Hand ändern) |
| 4 Migrieren | `pnpm model migrate --name ships` | Migration erzeugen und anwenden, Typen und Import-Map neu erzeugen (im Container) |
| 5 Import | `pnpm model import data/ships/sample-01.json [--dry-run]` | Upsert über `importKey`: neu, geändert oder unverändert. Eine Wiederholung schreibt nichts. |

Dateipfade dürfen auch relativ zu `data/` angegeben werden (`ships/sample-01.json`).

- Kommt eine neue Beispieldatei für eine bestehende Collection dazu: direkt importieren (Felder außerhalb des Modells werden als Hinweis gemeldet und nicht geschrieben), oder mit `infer` einen Entwurf aus ihr ableiten, mit `pnpm model compare ships` die Unterschiede zum geprüften Modell ansehen und von Hand übernehmen (oder `accept --force`, das die Prüfung verwirft).
- Gruppen (`group`) statt eigener Collections, keine Payload-Lokalisierung: `label.en`/`label.de` sind normale Felder.
- Jede Collection erhält ein Feld `import_key` (eindeutig, Titel im Admin-Panel), das der Import aus dem `importKey`-Pfad füllt. Payload erlaubt keinen verschachtelten Titel.
- Teilfelder mit dem Namen `id` heißen `source_id`. Payload legt für ein `id` in einer Gruppe keine Spalte an und verwirft den Wert stillschweigend.
- Der Import entfernt Leerraum am Anfang und Ende, fasst mehrfachen Leerraum zusammen und speichert leere Zeichenketten als leer (`null`). Er schreibt nur die Felder des Modells.
- Nach einer Modelländerung braucht der laufende Dev-Server einen Neustart (`docker compose restart payload`), damit die REST-Route der neuen Collection erscheint.
- Tests: `pnpm --dir tools/model-cli test`.

## Projektinstanzen erzeugen

`__master` ist die Vorlage für projektspezifische Instanzen in `../projects/<name>`. Jede Instanz hat ein eigenes Git-Repository und einen eigenen Compose-Stack (`payload-<name>`, eigene Datenbank und Ports).

```bash
pnpm model new museum-x --data data/ships   # anlegen, Beispieldaten mitnehmen, starten (Docker)
pnpm model new museum-x --no-up             # nur anlegen
pnpm model list                             # alle Instanzen mit Ports
pnpm model                                  # Menü: zuerst das Projekt wählen oder „New project instance →“
```

- **Vorlage ist der letzte Commit von `__master`**, nicht der Arbeitsstand. `new` bricht ab, solange übernommene Dateien uncommittete Änderungen haben. Nicht übernommen werden `data/`, `models/`, die erzeugten Collections, alle Migrationen nach `initial`, `tools/model-cli/` und dieses README.
- **Ports:** das nächste freie Paar über dem höchsten belegten (`__master` 3100/5433 → 3101/5434 …). Sie stehen in der `.env` und in `instance.json` der Instanz.
- `--data` kopiert Dateien oder Ordner nach `data/` der Instanz. Was unter `data/` von `__master` liegt, behält dort seinen Pfad.
- Nach dem Start erzeugt `new` Typen und Import-Map der Instanz neu (ohne die Schiffe aus `__master`) und committet sie.
- **Das `model-cli` gibt es nur hier.** Es arbeitet auf dem Projekt, in dessen Ordner es aufgerufen wird. In einer Instanz ruft `pnpm model` das Werkzeug aus `__master` auf; von hier aus wählt `--project <name>` die Instanz. Der Container einer Instanz bindet `tools/model-cli` für den Import schreibgeschützt ein (`MODEL_CLI_DIR` in ihrer `.env`). `__master` muss deshalb neben `projects/` liegen.
- Eine Instanz ist ein Abzug: Spätere Änderungen an `__master` erreichen bestehende Instanzen nicht von selbst. Löschen geht nur von Hand (`docker compose down -v` in der Instanz, dann den Ordner entfernen).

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
