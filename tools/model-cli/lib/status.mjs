// Pipeline status for one data file and its target collection, read from file dates only.
// Pure apart from the injected probe.

import path from 'node:path'
import { importStampPath, modelPaths, relative, sharedPaths } from './model-files.mjs'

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

/** The draft counts for this file only if it was inferred from it. */
function inferStep(file, times, draft) {
  const source = draft?.inferredFrom?.files?.[0]
  if (draft && source !== file) return { id: 'infer', number: 1, state: STATES.todo, detail: `the draft was inferred from ${source ?? 'another file'}` }
  return step('infer', 1, dateState([{ label: file, time: times.data }], times.draft), `cannot read ${file}`)
}

function importStep({ file, times, model, rel }, earlierSteps) {
  const notReady = earlierSteps.find((earlier) => earlier.state !== STATES.done)
  if (notReady) {
    // a blocked earlier step already names the step to run; otherwise that earlier step is due itself
    const reason = notReady.state === STATES.blocked ? notReady.detail : `run step ${notReady.number} first`
    return step('import', 5, { state: STATES.blocked }, reason)
  }
  if (!model?.importKey) return step('import', 5, { state: STATES.blocked }, `set "importKey" in ${rel.model}`)
  const inputs = [
    { label: file, time: times.data },
    { label: rel.model, time: times.model },
    { label: 'migration', time: times.migrate },
  ]
  return step('import', 5, dateState(inputs, times.imported), 'run the earlier steps first')
}

function readTimes(root, file, slug, probe) {
  const paths = modelPaths(root, slug)
  return {
    paths,
    times: {
      data: probe.mtime(path.join(root, file)),
      draft: probe.mtime(paths.draft),
      model: probe.mtime(paths.model),
      generated: probe.mtime(paths.generated),
      migrate: probe.mtime(sharedPaths(root).migrateStamp),
      imported: probe.mtime(importStampPath(root, slug, file)),
    },
  }
}

/**
 * @param {{ file: string, slug: string }} target project-relative data file and collection slug
 * @returns {{ file, slug, importKey, lastImport, steps: {id, number, state, detail}[], next: string|null }}
 */
export function targetStatus(root, { file, slug }, probe) {
  const { paths, times } = readTimes(root, file, slug, probe)
  const rel = { draft: relative(root, paths.draft), model: relative(root, paths.model), generated: relative(root, paths.generated) }
  const model = probe.readJson(paths.model)

  const infer = inferStep(file, times, probe.readJson(paths.draft))
  const accept = step('accept', 2, dateState([{ label: rel.draft, time: times.draft }], times.model), 'run step 1 first')
  const generate = step('generate', 3, dateState([{ label: rel.model, time: times.model }], times.generated), 'run step 2 first')
  const migrate = step('migrate', 4, dateState([{ label: rel.generated, time: times.generated }], times.migrate), 'run step 3 first')
  const steps = [infer, accept, generate, migrate, importStep({ file, times, model, rel }, [generate, migrate])]

  return {
    file,
    slug,
    importKey: model?.importKey ?? null,
    lastImport: probe.readJson(importStampPath(root, slug, file))?.at ?? null,
    steps,
    next: suggestNext(steps),
  }
}

/**
 * First step that has work to do. A changed draft needs a manual merge, so "accept" is never suggested
 * then; nor is "infer" once a reviewed model exists (re-inferring is only useful for a comparison).
 */
export function suggestNext(steps) {
  const hasModel = steps.find((candidate) => candidate.id === 'generate').state !== STATES.blocked
  const due = steps.find((candidate) => {
    if (candidate.id === 'accept' && candidate.state === STATES.changed) return false
    if (candidate.id === 'infer' && hasModel) return false
    return candidate.state === STATES.todo || candidate.state === STATES.changed
  })
  return due?.id ?? null
}
