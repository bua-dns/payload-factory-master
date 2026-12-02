// Plans an import: each record becomes create / update / unchanged / error. Pure apart from the injected lookup.

import { IMPORT_KEY_FIELD } from './generate.mjs'
import { getPath, planAction, toDoc } from './record-map.mjs'

export { IMPORT_KEY_FIELD }

export const RESULT_MARKER = '@@MODEL_CLI_RESULT@@'

function keyOf(model, doc) {
  const key = getPath(doc, model.importKey)
  return typeof key === 'string' && key !== '' ? key : null
}

async function planEntry(model, entry, seenKeys, findByKey) {
  const where = `${entry.file}#${entry.index}`
  const { doc, issues } = toDoc(model.fields, entry.record)
  if (!doc) return { row: { where, action: 'error', message: issues[0] }, issues }
  const key = keyOf(model, doc)
  if (!key) return { row: { where, action: 'error', message: `no value at importKey "${model.importKey}"` }, issues }
  if (seenKeys.has(key)) {
    return { row: { where, key, action: 'error', message: `duplicate key in the data (first at ${seenKeys.get(key)})` }, issues }
  }
  seenKeys.set(key, where)
  const keyedDoc = { [IMPORT_KEY_FIELD]: key, ...doc }
  return { row: { where, key, doc: keyedDoc, ...planAction(keyedDoc, await findByKey(key)) }, issues }
}

/**
 * @param {{ importKey: string, fields: object[] }} model
 * @param {{ file: string, index: number, record: unknown }[]} entries
 * @param {(key: string) => Promise<object[]>} findByKey stored documents whose import key equals `key`
 */
export async function planImport(model, entries, findByKey) {
  if (!model.importKey) throw new Error('the model has no "importKey"; set it in the reviewed model')
  const rows = []
  const issueCounts = new Map()
  const seenKeys = new Map()
  for (const entry of entries) {
    const { row, issues } = await planEntry(model, entry, seenKeys, findByKey)
    rows.push(row)
    for (const issue of issues) issueCounts.set(issue, (issueCounts.get(issue) ?? 0) + 1)
  }
  return { rows, issues: [...issueCounts].map(([message, count]) => ({ message, count })) }
}

export function summarize(slug, mode, plan) {
  const count = (action) => plan.rows.filter((row) => row.action === action).length
  return {
    slug,
    mode,
    total: plan.rows.length,
    create: count('create'),
    update: count('update'),
    unchanged: count('unchanged'),
    errors: plan.rows.filter((row) => row.action === 'error').map(({ where, key, message }) => ({ where, key, message })),
    issues: plan.issues,
  }
}

/** Finds the result line the container script prints between its log lines. */
export function parseResult(stdout) {
  const line = stdout.split(/\r?\n/).find((text) => text.startsWith(RESULT_MARKER))
  if (!line) throw new Error('the import script printed no result line (see the log above)')
  return JSON.parse(line.slice(RESULT_MARKER.length))
}
