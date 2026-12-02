import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseResult, planImport, RESULT_MARKER, summarize } from '../lib/import-plan.mjs'

const model = { importKey: 'label.en', fields: [{ name: 'label', type: 'group', fields: [{ name: 'en', type: 'text' }] }] }
const entry = (index, en) => ({ file: 'data/ships/a.json', index, record: { label: { en } } })

test('plans create, unchanged and update by import key, and sets import_key', async () => {
  const stored = { A: [{ id: 1, import_key: 'A', label: { en: 'A' } }], B: [{ id: 2, import_key: 'B', label: { en: 'b' } }] }
  const lookups = []
  const findByKey = async (key) => {
    lookups.push(key)
    return stored[key] ?? []
  }
  const plan = await planImport(model, [entry(0, 'A'), entry(1, 'New')], findByKey)
  assert.deepEqual(lookups, ['A', 'New'])
  assert.deepEqual(
    plan.rows.map((row) => [row.key, row.action]),
    [
      ['A', 'unchanged'],
      ['New', 'create'],
    ],
  )
  assert.deepEqual(plan.rows[1].doc, { import_key: 'New', label: { en: 'New' } })
})

test('records without a key and duplicate keys in the data are errors', async () => {
  const plan = await planImport(model, [entry(0, ''), entry(1, 'X'), entry(2, 'X')], async () => [])
  assert.deepEqual(
    plan.rows.map((row) => row.action),
    ['error', 'create', 'error'],
  )
  assert.match(plan.rows[2].message, /duplicate key in the data \(first at data\/ships\/a.json#1\)/)
})

test('summarize counts actions and lists errors and issues', async () => {
  const plan = await planImport(model, [entry(0, 'A'), { file: 'f', index: 0, record: { label: { en: 'B' }, extra: 1 } }], async () => [])
  const summary = summarize('ships', 'plan', plan)
  assert.equal(summary.create, 2)
  assert.deepEqual(summary.issues, [{ message: 'extra: not in the model (ignored)', count: 1 }])
})

test('a model without importKey is refused', async () => {
  await assert.rejects(planImport({ fields: [] }, [], async () => []), /no "importKey"/)
})

test('parseResult finds the marker line among log lines', () => {
  assert.deepEqual(parseResult(`log\r\n${RESULT_MARKER}{"total":1}\nmore`), { total: 1 })
  assert.throws(() => parseResult('only logs'), /no result line/)
})
