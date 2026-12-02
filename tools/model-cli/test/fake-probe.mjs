// A fake file tree for status and menu tests: { '/p/data/ships/a.json': { mtime: 1, json: {...} } }
import path from 'node:path'

import { importStampPath } from '../lib/model-files.mjs'

export function fakeProbe(files) {
  const norm = (file) => path.resolve(file)
  const table = new Map(Object.entries(files).map(([file, info]) => [norm(file), info]))
  const below = (dir) => {
    const prefix = norm(dir) + path.sep
    return [...table.keys()].filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length))
  }
  return {
    list: (dir, ext) => below(dir).filter((name) => !name.includes(path.sep) && name.endsWith(ext)).sort(),
    walk: (dir, ext) => below(dir).filter((name) => name.endsWith(ext)).map((name) => name.split(path.sep).join('/')).sort(),
    mtime: (file) => table.get(norm(file))?.mtime ?? null,
    readJson: (file) => table.get(norm(file))?.json ?? null,
  }
}

export const ROOT = path.resolve('/project')
export const FILE = 'data/ships/a.json'
export const TARGET = { file: FILE, slug: 'ships' }

/** File tree after the given steps ran in order (for data/ships/a.json → ships), each one tick later. */
export function treeAfter(steps, { importKey = 'label.en', draftFrom = FILE, extra = {} } = {}) {
  const files = { [`${ROOT}/${FILE}`]: { mtime: 1 }, ...extra }
  const outputs = {
    infer: `${ROOT}/models/ships.draft.json`,
    accept: `${ROOT}/models/ships.model.json`,
    generate: `${ROOT}/src/collections/generated/Ships.ts`,
    migrate: `${ROOT}/.model-runs/migrate.json`,
    import: importStampPath(ROOT, 'ships', FILE),
  }
  steps.forEach((step, index) => {
    files[outputs[step]] = { mtime: 10 + index }
  })
  if (files[outputs.infer]) files[outputs.infer].json = { inferredFrom: { files: [draftFrom] } }
  if (files[outputs.accept]) files[outputs.accept].json = { importKey }
  if (files[outputs.import]) files[outputs.import].json = { at: '2026-12-02T11:00:00.000Z' }
  return files
}
