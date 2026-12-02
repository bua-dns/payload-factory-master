import assert from 'node:assert/strict'
import { test } from 'node:test'

import { datasetStatus, dateState } from '../lib/status.mjs'
import { fakeProbe, ROOT, treeAfter } from './fake-probe.mjs'

const states = (status) => status.steps.map((step) => `${step.id}:${step.state}`)

test('dateState: missing input, missing output, newer input, up to date', () => {
  assert.equal(dateState([{ label: 'a', time: null }], 5).state, 'blocked')
  assert.equal(dateState([{ label: 'a', time: 1 }], null).state, 'todo')
  assert.deepEqual(dateState([{ label: 'a', time: 9 }], 5), { state: 'changed', input: 'a' })
  assert.equal(dateState([{ label: 'a', time: 1 }], 5).state, 'done')
})

test('fresh dataset: infer is due, the rest waits', () => {
  const status = datasetStatus(ROOT, 'ships', fakeProbe(treeAfter([])))
  assert.deepEqual(states(status), ['infer:todo', 'accept:blocked', 'generate:blocked', 'migrate:blocked', 'import:blocked'])
  assert.equal(status.next, 'infer')
  assert.equal(status.steps[4].detail, 'run step 2 first')
})

test('after migrate, import is suggested; after import, nothing is due', () => {
  const migrated = datasetStatus(ROOT, 'ships', fakeProbe(treeAfter(['infer', 'accept', 'generate', 'migrate'])))
  assert.equal(migrated.next, 'import')
  const imported = datasetStatus(ROOT, 'ships', fakeProbe(treeAfter(['infer', 'accept', 'generate', 'migrate', 'import'])))
  assert.equal(imported.next, null)
  assert.equal(imported.lastImport, '2026-12-02T11:00:00.000Z')
})

test('a re-inferred draft is not suggested for accept (manual merge) and does not block import', () => {
  const tree = treeAfter(['accept', 'generate', 'migrate', 'import', 'infer'])
  const status = datasetStatus(ROOT, 'ships', fakeProbe(tree))
  assert.equal(status.steps[1].state, 'changed')
  assert.equal(status.next, null)
})

test('a model newer than the generated file makes generate due and blocks import', () => {
  const tree = treeAfter(['infer', 'generate', 'migrate', 'accept'])
  const status = datasetStatus(ROOT, 'ships', fakeProbe(tree))
  assert.equal(status.next, 'generate')
  assert.equal(status.steps[4].state, 'blocked')
  assert.equal(status.steps[4].detail, 'run step 3 first')
})

test('import is blocked while the model has no importKey', () => {
  const tree = treeAfter(['infer', 'accept', 'generate', 'migrate'], { importKey: null })
  const status = datasetStatus(ROOT, 'ships', fakeProbe(tree))
  assert.equal(status.steps[4].detail, 'set "importKey" in models/ships.model.json')
})
