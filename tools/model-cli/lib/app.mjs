// Command table of model-cli. main(argv, deps) is the only entry point; the menu calls it too.

import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { compareModels } from './compare.mjs'
import { composeExec } from './docker.mjs'
import { createInstance, startInstance } from './factory.mjs'
import { renderCollection, renderIndex } from './generate.mjs'
import { parseResult } from './import-plan.mjs'
import { inferModel } from './infer.mjs'
import {
  fsProbe,
  importStampPath,
  listDataFiles,
  listModels,
  modelPaths,
  readJson,
  readModel,
  readRecords,
  relative,
  resolveDataFile,
  sharedPaths,
  SLUG_PATTERN,
  slugFor,
  writeJson,
  writeText,
} from './model-files.mjs'
import { instanceRoot, listInstances, MASTER_ROOT, PROJECTS_DIR } from './projects.mjs'
import { targetStatus } from './status.mjs'

export const USAGE = `model-cli: derive Payload collections from sample JSON under data/ and import the records

Usage: node tools/model-cli/cli.mjs <command> [arguments] [options]   (or: pnpm model …)
       no command in a terminal opens the interactive menu

  The steps work on the project the current directory belongs to (__master, or an instance in
  ../projects when run there); --project <name> picks an instance from anywhere.

  <file> is any .json file under data/ (an object = one record, an array = one record per item).
  The collection is named after the file's folder (data/ships/a.json -> ships), or after the file
  itself when it sits directly in data/; --slug <slug> chooses another one.

  status [<file>] [--slug s]        pipeline status per data file
  infer <file> [--slug s]           1  write models/<slug>.draft.json from that file
  accept <slug> [--force]           2  copy the draft to models/<slug>.model.json (the reviewed model)
  compare <slug>                    compare the draft with the reviewed model
  generate                          3  write src/collections/generated/*.ts from all reviewed models
  migrate [--name <name>]           4  create and apply a migration, regenerate types (docker)
  import <file> [--slug s] [--dry-run]  5  upsert the file's records by importKey (docker)
  menu                              open the interactive menu

  new <name> [--data <path>]… [--no-up]  create the project instance ../projects/<name> from master's
                                    last commit, copy sample files/folders into its data/, start it (docker)
  list                              the project instances
`

const OPTIONS = {
  force: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  name: { type: 'string' },
  slug: { type: 'string' },
  project: { type: 'string' },
  data: { type: 'string', multiple: true },
  'no-up': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
}

function checkSlug(slug) {
  if (!SLUG_PATTERN.test(slug ?? '')) throw new Error(`invalid collection slug "${slug}" (lowercase letters, digits, "-"; starts with a letter)`)
  return slug
}

/** A data file argument plus the collection it goes to. */
function target(root, given, options) {
  if (!given) throw new Error('name a data file under data/ (see "status" for the list)')
  const file = resolveDataFile(root, given)
  return { file, slug: checkSlug(options.slug ?? slugFor(file)) }
}

function requireSlug(given) {
  if (!given) throw new Error('name the collection slug, e.g. "ships"')
  return checkSlug(given)
}

function status({ root, arg, options }) {
  const targets = arg ? [target(root, arg, options)] : listDataFiles(root).map(({ file }) => ({ file, slug: options.slug ?? slugFor(file) }))
  return { files: targets.map((each) => targetStatus(root, each, fsProbe)) }
}

function infer({ root, arg, options }) {
  const { file, slug } = target(root, arg, options)
  const entries = readRecords(root, file)
  if (entries.length === 0) throw new Error(`no records in ${file}`)
  const draft = inferModel(slug, entries.map((entry) => entry.record), [file])
  const { draft: draftFile } = modelPaths(root, slug)
  writeJson(draftFile, draft)
  return { draft: relative(root, draftFile), records: entries.length, fields: draft.fields.length, importKey: draft.importKey }
}

function accept({ root, arg, options }) {
  const slug = requireSlug(arg)
  const paths = modelPaths(root, slug)
  if (!fs.existsSync(paths.draft)) throw new Error(`no draft for "${slug}": run "infer" first`)
  if (fs.existsSync(paths.model) && !options.force) {
    throw new Error(`${relative(root, paths.model)} exists. Run "compare ${slug}" and merge by hand, or use --force to replace it`)
  }
  // written fresh, not copied: a copy keeps the draft's mtime on Windows, and the status compares mtimes
  writeText(paths.model, fs.readFileSync(paths.draft, 'utf8'))
  return { model: relative(root, paths.model), replaced: Boolean(options.force) }
}

function compare({ root, arg }) {
  const slug = requireSlug(arg)
  const paths = modelPaths(root, slug)
  return { slug, ...compareModels(readJson(paths.draft), readJson(paths.model)) }
}

function generate({ root }) {
  const slugs = listModels(root)
  if (slugs.length === 0) throw new Error('no reviewed models in models/ (run "accept" first)')
  const written = slugs.map((slug) => {
    const file = modelPaths(root, slug).generated
    writeText(file, renderCollection(readModel(root, slug)))
    return relative(root, file)
  })
  const index = path.join(sharedPaths(root).generatedDir, 'index.ts')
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

async function importRecords({ root, arg, options, exec }) {
  const { file, slug } = target(root, arg, options)
  readModel(root, slug) // fail early on the host if there is no reviewed model
  const mode = options['dry-run'] ? 'plan' : 'write'
  const stdout = await runInContainer(exec, ['pnpm', 'payload', 'run', 'tools/model-cli/container/import-run.ts', file, slug, mode])
  const result = parseResult(stdout)
  if (mode === 'write' && result.errors.length === 0) {
    writeJson(importStampPath(root, slug, file), { at: new Date().toISOString(), ...result })
  }
  return result
}

async function newInstance({ arg, options, factory }) {
  const instance = await factory.create({ name: arg, data: options.data ?? [] })
  if (options['no-up']) return { ...instance, started: false }
  try {
    return { ...instance, ...(await factory.start(instance)) }
  } catch (error) {
    throw new Error(`instance created in ${instance.root}, but starting it failed: ${error.message}. Start it there with "docker compose up -d".`)
  }
}

function list({ factory }) {
  return { instances: factory.list() }
}

const COMMANDS = { status, infer, accept, compare, generate, migrate, import: importRecords, new: newInstance, list }

/** Factory commands always work from master and the projects folder next to it. */
function defaultFactory(masterRoot, projectsDir) {
  return {
    create: (options) => createInstance({ ...options, masterRoot, projectsDir }),
    start: (instance) => startInstance(instance),
    list: () => listInstances(projectsDir),
  }
}

/** The project to work on (--project wins over deps.root) and the defaults that depend on it. */
function resolveProject(options, deps) {
  const projectsDir = deps.projectsDir ?? PROJECTS_DIR
  const root = options.project ? instanceRoot(projectsDir, options.project) : (deps.root ?? MASTER_ROOT)
  return {
    root,
    exec: deps.exec ?? ((args) => composeExec(args, root)),
    factory: deps.factory ?? defaultFactory(MASTER_ROOT, projectsDir),
  }
}

function defaultEmit(result) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

/**
 * @param {string[]} argv command and arguments
 * @param {{ root?: string, projectsDir?: string, emit?: (result: object) => void, exec?: Function,
 *           factory?: object, menu?: (choice: { root: string, chosen: boolean }) => Promise<number> }} deps
 *   root: the project to work on unless --project names one; exec: runs a command in its payload container
 * @returns {Promise<number>} exit code
 */
export async function main(argv, deps = {}) {
  const { emit = defaultEmit, menu } = deps
  const { values: options, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  const { root, exec, factory } = resolveProject(options, deps)
  const [name, arg] = positionals
  if (name === 'menu' && menu) return menu({ root, chosen: Boolean(options.project) })
  const command = COMMANDS[name]
  if (!command || options.help) {
    process.stderr.write(USAGE)
    return command || options.help ? 0 : 1
  }
  emit(await command({ root, arg, options, exec, factory }))
  return 0
}
