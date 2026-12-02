// A fake file tree for status and menu tests: { '/p/data/ships/a.json': { mtime: 1, json: {...} } }
import path from 'node:path'

export function fakeProbe(files) {
  const norm = (file) => path.resolve(file)
  const table = new Map(Object.entries(files).map(([file, info]) => [norm(file), info]))
  return {
    list(dir, ext) {
      const prefix = norm(dir) + path.sep
      return [...table.keys()]
        .filter((file) => file.startsWith(prefix) && !file.slice(prefix.length).includes(path.sep) && file.endsWith(ext))
        .map((file) => file.slice(prefix.length))
        .sort()
    },
    dirs(dir) {
      const prefix = norm(dir) + path.sep
      const names = [...table.keys()].filter((file) => file.startsWith(prefix)).map((file) => file.slice(prefix.length).split(path.sep))
      return [...new Set(names.filter((parts) => parts.length > 1).map((parts) => parts[0]))].sort()
    },
    mtime: (file) => table.get(norm(file))?.mtime ?? null,
    readJson: (file) => table.get(norm(file))?.json ?? null,
  }
}

export const ROOT = path.resolve('/project')

/** File tree after the given steps ran in order, each one tick later. */
export function treeAfter(steps, { importKey = 'label.en' } = {}) {
  const files = { [`${ROOT}/data/ships/a.json`]: { mtime: 1 } }
  const outputs = {
    infer: `${ROOT}/models/ships.draft.json`,
    accept: `${ROOT}/models/ships.model.json`,
    generate: `${ROOT}/src/collections/generated/Ships.ts`,
    migrate: `${ROOT}/.model-runs/migrate.json`,
    import: `${ROOT}/.model-runs/ships/import.json`,
  }
  steps.forEach((step, index) => {
    files[outputs[step]] = { mtime: 10 + index }
  })
  if (files[outputs.accept]) files[outputs.accept].json = { importKey }
  if (files[outputs.import]) files[outputs.import].json = { at: '2026-12-02T11:00:00.000Z' }
  return files
}
