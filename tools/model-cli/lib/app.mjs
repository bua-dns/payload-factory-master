// Command table of model-cli. main(argv, deps) is the only entry point; the menu calls it too.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { compareModels } from './compare.mjs'
import { composeExec } from './docker.mjs'
import { renderCollection, renderIndex } from './generate.mjs'
import { parseResult } from './import-plan.mjs'
import { inferModel } from './infer.mjs'
import {
  datasetPaths,
  fsProbe,
  listDatasets,
  listModels,
  PROJECT_ROOT,
  readJson,
  readModel,
  readRecords,
  relative,
  sharedPaths,
  writeJson,
  writeText,
} from './model-files.mjs'
import { datasetStatus } from './status.mjs'

export const USAGE = `model-cli: derive Payload collections from sample JSON in data/<slug>/ and import the records

Usage: node tools/model-cli/cli.mjs <command> [slug] [options]
       (no command in a terminal: interactive menu)

  status [slug]            pipeline status per dataset
  infer <slug>             1  write models/<slug>.draft.json from data/<slug>/*.json
  accept <slug> [--force]  2  copy the draft to models/<slug>.model.json (the reviewed model)
  compare <slug>           compare the draft with the reviewed model
  generate                 3  write src/collections/generated/*.ts from all reviewed models
  migrate [--name <name>]  4  create and apply a migration, regenerate types (docker)
  import <slug> [--dry-run]  5  upsert the records by importKey (docker)
  menu                     open the interactive menu
`

const OPTIONS = {
  force: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  name: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
}

function resolveSlug(root, given) {
  if (given) return given
  const datasets = listDatasets(root)
  if (datasets.length === 1) return datasets[0]
  throw new Error(`name the dataset: ${datasets.join(', ') || '(none in data/)'}`)
}

function status({ root, slug }) {
  const slugs = slug ? [slug] : listDatasets(root)
  return { datasets: slugs.map((each) => datasetStatus(root, each, fsProbe)) }
}

function infer({ root, slug }) {
  const { files, entries } = readRecords(root, slug)
  if (entries.length === 0) throw new Error(`no records in data/${slug}`)
  const draft = inferModel(slug, entries.map((entry) => entry.record), files)
  const { draft: file } = datasetPaths(root, slug)
  writeJson(file, draft)
  return { draft: relative(root, file), records: entries.length, fields: draft.fields.length, importKey: draft.importKey }
}

function accept({ root, slug, options }) {
  const paths = datasetPaths(root, slug)
  if (!fs.existsSync(paths.draft)) throw new Error(`no draft: run "infer ${slug}" first`)
  if (fs.existsSync(paths.model) && !options.force) {
    throw new Error(`${relative(root, paths.model)} exists. Run "compare ${slug}" and merge by hand, or use --force to replace it`)
  }
  // written fresh, not copied: a copy keeps the draft's mtime on Windows, and the status compares mtimes
  writeText(paths.model, fs.readFileSync(paths.draft, 'utf8'))
  return { model: relative(root, paths.model), replaced: Boolean(options.force) }
}

function compare({ root, slug }) {
  const paths = datasetPaths(root, slug)
  return { slug, ...compareModels(readJson(paths.draft), readJson(paths.model)) }
}

function generate({ root }) {
  const slugs = listModels(root)
  if (slugs.length === 0) throw new Error('no reviewed models in models/ (run "accept" first)')
  const { generatedDir } = sharedPaths(root)
  const written = slugs.map((slug) => {
    const file = datasetPaths(root, slug).generated
    writeText(file, renderCollection(readModel(root, slug)))
    return relative(root, file)
  })
  const index = path.join(generatedDir, 'index.ts')
  writeText(index, renderIndex(slugs))
  return { written: [...written, relative(root, index)] }
}

async function runInContainer(exec, args) {
  const { code, stdout } = await exec(args)
  if (code !== 0) throw new Error(`"${args.join(' ')}" failed in the payload container (exit ${code})`)
  return stdout
}

async function migrate({ root, options, exec }) {
  const name = options.name ?? 'model'
  if (!/^[a-z0-9_-]+$/i.test(name)) throw new Error('--name: letters, digits, "-" and "_" only')
  const migrationsDir = path.join(root, 'src', 'migrations')
  const before = new Set(fsProbe.list(migrationsDir, '.ts'))
  await runInContainer(exec, ['pnpm', 'payload', 'migrate:create', name, '--skip-empty'])
  await runInContainer(exec, ['pnpm', 'payload', 'migrate'])
  await runInContainer(exec, ['pnpm', 'generate:types'])
  await runInContainer(exec, ['pnpm', 'generate:importmap'])
  const created = fsProbe.list(migrationsDir, '.ts').filter((file) => !before.has(file) && file !== 'index.ts')
  const at = new Date().toISOString()
  writeJson(sharedPaths(root).migrateStamp, { at, created })
  return { created: created.map((file) => `src/migrations/${file}`), at }
}

async function importRecords({ root, slug, options, exec }) {
  readModel(root, slug) // fail early on the host if there is no reviewed model
  const mode = options['dry-run'] ? 'plan' : 'write'
  const stdout = await runInContainer(exec, ['pnpm', 'payload', 'run', 'tools/model-cli/container/import-run.ts', slug, mode])
  const result = parseResult(stdout)
  if (mode === 'write' && result.errors.length === 0) {
    writeJson(datasetPaths(root, slug).importStamp, { at: new Date().toISOString(), ...result })
  }
  return result
}

const COMMANDS = {
  status: { run: status, slug: 'optional' },
  infer: { run: infer, slug: 'required' },
  accept: { run: accept, slug: 'required' },
  compare: { run: compare, slug: 'required' },
  generate: { run: generate },
  migrate: { run: migrate },
  import: { run: importRecords, slug: 'required' },
}

function defaultEmit(result) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

/**
 * @param {string[]} argv command and arguments
 * @param {{ root?: string, emit?: (result: object) => void, exec?: Function, menu?: Function }} deps
 * @returns {Promise<number>} exit code
 */
export async function main(argv, deps = {}) {
  const { root = PROJECT_ROOT, emit = defaultEmit, exec = composeExec, menu } = deps
  const { values: options, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  const [name, given] = positionals
  if (name === 'menu' && menu) return menu()
  const command = COMMANDS[name]
  if (!command || options.help) {
    process.stderr.write(USAGE)
    return command || options.help ? 0 : 1
  }
  const slug = command.slug === 'required' ? resolveSlug(root, given) : given
  emit(await command.run({ root, slug, options, exec }))
  return 0
}
