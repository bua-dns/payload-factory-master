// Where the pipeline's files live, and reading/writing them. Used on the host and inside the container.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pascalCase } from './generate.mjs'

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

export function sharedPaths(root) {
  return {
    dataRoot: path.join(root, 'data'),
    modelsDir: path.join(root, 'models'),
    generatedDir: path.join(root, 'src', 'collections', 'generated'),
    migrateStamp: path.join(root, '.model-runs', 'migrate.json'),
  }
}

export function modelPaths(root, slug) {
  const shared = sharedPaths(root)
  return {
    draft: path.join(shared.modelsDir, `${slug}.draft.json`),
    model: path.join(shared.modelsDir, `${slug}.model.json`),
    generated: path.join(shared.generatedDir, `${pascalCase(slug)}.ts`),
  }
}

/** Stamp of the last clean import of one data file into one collection. */
export function importStampPath(root, slug, dataFile) {
  const name = dataFile.replace(/^data\//, '').replace(/[^A-Za-z0-9._-]+/g, '_')
  return path.join(root, '.model-runs', slug, `${name}.import.json`)
}

export function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/')
}

export const SLUG_PATTERN = /^[a-z][a-z0-9-]*$/

function toSlug(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '')
  return slug || 'records'
}

/** Suggested collection for a data file: its folder (data/ships/a.json → ships), else its name (data/ports.json → ports). */
export function slugFor(dataFile) {
  const parts = dataFile.replace(/^data\//, '').split('/')
  const name = parts.length > 1 ? parts.at(-2) : parts[0].replace(/\.json$/i, '')
  return toSlug(name)
}

/** Accepts "data/ships/a.json", "ships/a.json" or an absolute path; returns the project-relative path. */
export function resolveDataFile(root, given) {
  const { dataRoot } = sharedPaths(root)
  const candidates = [path.resolve(root, given), path.resolve(dataRoot, given)]
  const found = candidates.find((file) => file.startsWith(dataRoot + path.sep) && fs.existsSync(file))
  if (!found) throw new Error(`no such file under data/: ${given}`)
  return relative(root, found)
}

/** Reads the file system for the status module; tests pass a fake with the same shape. */
export const fsProbe = {
  list(dir, ext) {
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir).filter((name) => name.endsWith(ext)).sort()
  },
  /** Files with this extension anywhere below dir, as paths relative to dir with "/" separators. */
  walk(dir, ext) {
    if (!fs.existsSync(dir)) return []
    return fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
      .map((entry) => relative(dir, path.join(entry.parentPath, entry.name)))
      .sort()
  },
  mtime(file) {
    return fs.existsSync(file) ? fs.statSync(file).mtimeMs : null
  },
  readJson(file) {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  },
}

/** Every .json file under data/, newest first: { file: 'data/…', mtime }. */
export function listDataFiles(root, probe = fsProbe) {
  const { dataRoot } = sharedPaths(root)
  return probe
    .walk(dataRoot, '.json')
    .map((name) => ({ file: `data/${name}`, mtime: probe.mtime(path.join(dataRoot, name)) ?? 0 }))
    .sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file))
}

export function listModels(root, probe = fsProbe) {
  const { modelsDir } = sharedPaths(root)
  return probe.list(modelsDir, '.model.json').map((name) => name.replace(/\.model\.json$/, ''))
}

/**
 * The records of one data file: an array holds one record per item, an object is one record.
 * @param {string} dataFile project-relative, e.g. "data/ships/sample-01.json"
 * @returns {{ file: string, index: number, record: unknown }[]}
 */
export function readRecords(root, dataFile) {
  const content = readJson(path.join(root, dataFile))
  const records = Array.isArray(content) ? content : [content]
  return records.map((record, index) => ({ file: dataFile, index, record }))
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error.message}`)
  }
}

/** Writes completely or not at all (temp file + rename). */
export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, text)
  fs.renameSync(temp, file)
}

export function writeJson(file, value) {
  writeText(file, `${JSON.stringify(value, null, 2)}\n`)
}

export function readModel(root, slug) {
  const { model } = modelPaths(root, slug)
  if (!fs.existsSync(model)) throw new Error(`no reviewed model: ${relative(root, model)} (run "accept ${slug}" first)`)
  return readJson(model)
}
