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

export function datasetPaths(root, slug) {
  const shared = sharedPaths(root)
  return {
    dataDir: path.join(shared.dataRoot, slug),
    draft: path.join(shared.modelsDir, `${slug}.draft.json`),
    model: path.join(shared.modelsDir, `${slug}.model.json`),
    generated: path.join(shared.generatedDir, `${pascalCase(slug)}.ts`),
    importStamp: path.join(root, '.model-runs', slug, 'import.json'),
  }
}

export function relative(root, file) {
  return path.relative(root, file).split(path.sep).join('/')
}

/** Reads the file system for the status module; tests pass a fake with the same shape. */
export const fsProbe = {
  list(dir, ext) {
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir).filter((name) => name.endsWith(ext)).sort()
  },
  dirs(dir) {
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  },
  mtime(file) {
    return fs.existsSync(file) ? fs.statSync(file).mtimeMs : null
  },
  readJson(file) {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  },
}

/** Datasets are the folders under data/ that hold at least one .json file; the folder name is the slug. */
export function listDatasets(root, probe = fsProbe) {
  const { dataRoot } = sharedPaths(root)
  return probe.dirs(dataRoot).filter((slug) => probe.list(path.join(dataRoot, slug), '.json').length > 0)
}

export function listModels(root, probe = fsProbe) {
  const { modelsDir } = sharedPaths(root)
  return probe.list(modelsDir, '.model.json').map((name) => name.replace(/\.model\.json$/, ''))
}

/**
 * Every record of a dataset. A file holds one record (an object) or several (an array).
 * @returns {{ files: string[], entries: { file: string, index: number, record: unknown }[] }}
 */
export function readRecords(root, slug) {
  const { dataDir } = datasetPaths(root, slug)
  const files = fsProbe.list(dataDir, '.json')
  const entries = files.flatMap((name) => {
    const content = readJson(path.join(dataDir, name))
    const records = Array.isArray(content) ? content : [content]
    return records.map((record, index) => ({ file: `data/${slug}/${name}`, index, record }))
  })
  return { files: files.map((name) => `data/${slug}/${name}`), entries }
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
  const { model } = datasetPaths(root, slug)
  if (!fs.existsSync(model)) throw new Error(`no reviewed model: ${relative(root, model)} (run "accept ${slug}" first)`)
  return readJson(model)
}
