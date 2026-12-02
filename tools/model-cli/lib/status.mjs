// Pipeline status per dataset, read from file dates only. Pure apart from the injected probe.

import path from 'node:path'
import { datasetPaths, relative, sharedPaths } from './model-files.mjs'

export const STATES = { done: 'done', todo: 'todo', changed: 'changed', blocked: 'blocked' }

/**
 * @param {{ label: string, time: number|null }[]} inputs
 * @param {number|null} outputTime
 */
export function dateState(inputs, outputTime) {
  const missing = inputs.find((input) => input.time === null)
  if (missing) return { state: STATES.blocked, input: missing.label }
  if (outputTime === null) return { state: STATES.todo }
  const newer = inputs.find((input) => input.time > outputTime)
  return newer ? { state: STATES.changed, input: newer.label } : { state: STATES.done }
}

function describe(result, blockedReason) {
  if (result.state === STATES.done) return 'up to date'
  if (result.state === STATES.todo) return 'not run yet'
  if (result.state === STATES.changed) return `input changed since the last run: ${result.input}`
  return blockedReason
}

function step(id, number, result, blockedReason) {
  return { id, number, state: result.state, detail: describe(result, blockedReason) }
}

function importStep(times, earlierSteps, model, rel) {
  const result = dateState(
    [
      { label: 'data', time: times.data },
      { label: rel.model, time: times.model },
      { label: 'migration', time: times.migrate },
    ],
    times.imported,
  )
  const notReady = earlierSteps.find((earlier) => earlier.state !== STATES.done)
  if (notReady) {
    // a blocked earlier step already names the step to run; otherwise that earlier step is due itself
    const reason = notReady.state === STATES.blocked ? notReady.detail : `run step ${notReady.number} first`
    return step('import', 5, { state: STATES.blocked }, reason)
  }
  if (!model?.importKey) return step('import', 5, { state: STATES.blocked }, `set "importKey" in ${rel.model}`)
  return step('import', 5, result, 'run the earlier steps first')
}

function readTimes(root, slug, probe) {
  const paths = datasetPaths(root, slug)
  const dataFiles = probe.list(paths.dataDir, '.json').map((name) => path.join(paths.dataDir, name))
  const dataTimes = dataFiles.map((file) => probe.mtime(file)).filter((time) => time !== null)
  return {
    paths,
    dataFiles,
    times: {
      data: dataTimes.length ? Math.max(...dataTimes) : null,
      draft: probe.mtime(paths.draft),
      model: probe.mtime(paths.model),
      generated: probe.mtime(paths.generated),
      migrate: probe.mtime(sharedPaths(root).migrateStamp),
      imported: probe.mtime(paths.importStamp),
    },
  }
}

/**
 * @returns {{ slug, files, importKey, lastImport, steps: {id, number, state, detail}[], next: string|null }}
 */
export function datasetStatus(root, slug, probe) {
  const { paths, dataFiles, times } = readTimes(root, slug, probe)
  const rel = { data: `data/${slug}`, draft: relative(root, paths.draft), model: relative(root, paths.model), generated: relative(root, paths.generated) }
  const model = probe.readJson(paths.model)

  const infer = step('infer', 1, dateState([{ label: rel.data, time: times.data }], times.draft), `no JSON files in ${rel.data}`)
  const accept = step('accept', 2, dateState([{ label: rel.draft, time: times.draft }], times.model), 'run step 1 first')
  const generate = step('generate', 3, dateState([{ label: rel.model, time: times.model }], times.generated), 'run step 2 first')
  const migrate = step('migrate', 4, dateState([{ label: rel.generated, time: times.generated }], times.migrate), 'run step 3 first')
  const steps = [infer, accept, generate, migrate, importStep(times, [generate, migrate], model, rel)]

  return {
    slug,
    files: dataFiles.length,
    importKey: model?.importKey ?? null,
    lastImport: probe.readJson(paths.importStamp)?.at ?? null,
    steps,
    next: suggestNext(steps),
  }
}

/** First step that has work to do. A changed draft needs a manual merge, so "accept" is never suggested then. */
export function suggestNext(steps) {
  const due = steps.find((candidate) => {
    if (candidate.id === 'accept' && candidate.state === STATES.changed) return false
    return candidate.state === STATES.todo || candidate.state === STATES.changed
  })
  return due?.id ?? null
}
