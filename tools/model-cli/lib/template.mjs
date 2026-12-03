// What a new project instance takes from master, and how its files are personalized. Pure text functions.

import path from 'node:path'

/** The last master migration an instance starts with (Users, Media). Later ones belong to the ships demo. */
export const BASE_MIGRATION = '20261202_075959_initial'

/** Master paths that never go into an instance: the ships demo, the CLI itself, master's README. */
const NOT_IN_TEMPLATE = ['data/', 'models/', 'tools/model-cli/', 'src/collections/generated/', 'README.md']

/** @param {string} file path relative to master, "/" separators (as git ls-files prints it) */
export function isTemplateFile(file) {
  if (NOT_IN_TEMPLATE.some((prefix) => file === prefix || file.startsWith(prefix))) return false
  if (file.startsWith('src/migrations/')) return path.posix.basename(file).startsWith(`${BASE_MIGRATION}.`)
  return true
}

function replaceLine(text, pattern, replacement, what) {
  if (!pattern.test(text)) throw new Error(`template: cannot find ${what} in master's file`)
  return text.replace(pattern, replacement)
}

/** Own compose project name, plus master's model-cli mounted where the import script expects it. */
export function personalizeCompose(text, name) {
  const named = replaceLine(text, /^name: .*$/m, `name: payload-${name}`, '"name:" in docker-compose.yml')
  const mount = [
    '      # model-cli lives only in __master; the import runs in this container (path set in .env)',
    '      - ${MODEL_CLI_DIR}:/home/node/app/tools/model-cli:ro',
  ].join('\n')
  return replaceLine(named, /^(\s*- pnpm_store:\/pnpm-store)$/m, `$1\n${mount}`, 'the pnpm_store volume line')
}

export function personalizePackage(text, name, cliCommand) {
  const pkg = JSON.parse(text)
  pkg.name = `payload-${name}`
  pkg.description = `Payload project instance "${name}" (created by __master/tools/model-cli)`
  pkg.scripts = { ...pkg.scripts, model: cliCommand }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

/** .env from master's .env.example: every given key replaced, or appended when the example lacks it. */
export function renderEnv(example, values) {
  let text = example.endsWith('\n') ? example : `${example}\n`
  for (const [key, value] of Object.entries(values)) {
    const line = new RegExp(`^${key}=.*$`, 'm')
    text = line.test(text) ? text.replace(line, `${key}=${value}`) : `${text}${key}=${value}\n`
  }
  return text
}

export function renderGitignoreTail() {
  return ['', '# mount point of __master/tools/model-cli (see docker-compose.yml)', '/tools/model-cli/', ''].join('\n')
}

/** src/migrations/index.ts in the format Payload writes it. */
export function renderMigrationsIndex(names) {
  const imports = names.map((name) => `import * as migration_${name} from './${name}';`)
  const entries = names.map((name) => [
    '  {',
    `    up: migration_${name}.up,`,
    `    down: migration_${name}.down,`,
    `    name: '${name}',`,
    '  },',
  ])
  return [...imports, '', 'export const migrations = [', ...entries.flat(), '];', ''].join('\n')
}

/** German, like master's README. */
export function renderReadme(instance, cliCommand) {
  const { name, appPort, dbPort, masterSha, created } = instance
  return `# Payload-Instanz „${name}“

Projektinstanz, erzeugt am ${created.slice(0, 10)} aus \`__master\` @ \`${masterSha.slice(0, 7)}\` (\`pnpm model new ${name}\`).
Payload CMS mit PostgreSQL in Docker, Aufbau wie in \`__master\` (dort: README, Abschnitte „Starten“ und „Sicherung“).

| | |
|---|---|
| Admin-Panel | <http://localhost:${appPort}/admin> (beim ersten Aufruf das erste Admin-Konto anlegen) |
| REST-API | <http://localhost:${appPort}/api/<collection>> |
| PostgreSQL vom Host | \`localhost:${dbPort}\`, Benutzer, Passwort und Datenbank jeweils \`payload\` |
| Compose-Projekt | \`payload-${name}\` (\`docker compose up -d\` / \`docker compose down\`; \`down -v\` **löscht die Datenbank**) |

## Datenmodell aus Beispieldaten

Beispieldateien nach \`data/<collection>/*.json\` legen, dann in diesem Ordner:

\`\`\`bash
pnpm model            # Menü; oder einzeln: infer → accept → generate → migrate → import
\`\`\`

\`pnpm model\` ruft \`${cliCommand}\` auf: Das Werkzeug liegt nur in \`__master\`, und der Container bindet es für den Import schreibgeschützt ein (\`MODEL_CLI_DIR\` in \`.env\`). \`__master\` muss deshalb neben \`projects/\` liegen. Wird es verschoben, \`MODEL_CLI_DIR\` und das Skript \`model\` in \`package.json\` anpassen.

Geprüfte Modelle (\`models/*.model.json\`), erzeugte Collections (\`src/collections/generated/\`) und Migrationen (\`src/migrations/\`) gehören in dieses Repository.
`
}
