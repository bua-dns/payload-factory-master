import assert from 'node:assert/strict'
import { test } from 'node:test'

import { dateState, targetStatus } from '../lib/status.mjs'
import { fakeProbe, ROOT, TARGET, treeAfter } from './fake-probe.mjs'

const states = (status) => status.steps.map((step) => `${step.id}:${step.state}`)
const statusAfter = (steps, options) => targetStatus(ROOT, TARGET, fakeProbe(treeAfter(steps, options)))

test('dateState: missing input, missing output, newer input, up to date', () => {
  assert.equal(dateState([{ label: 'a', time: null }], 5).state, 'blocked')
  assert.equal(dateState([{ label: 'a', time: 1 }], null).state, 'todo')
  assert.deepEqual(dateState([{ label: 'a', time: 9 }], 5), { state: 'changed', input: 'a' })
  assert.equal(dateState([{ label: 'a', time: 1 }], 5).state, 'done')
})

test('fresh file: infer is due, the rest waits', () => {
  const status = statusAfter([])
  assert.deepEqual(states(status), ['infer:todo', 'accept:blocked', 'generate:blocked', 'migrate:blocked', 'import:blocked'])
  assert.equal(status.next, 'infer')
  assert.equal(status.steps[4].detail, 'run step 2 first')
})

test('after migrate, import is suggested; after import, nothing is due', () => {
  assert.equal(statusAfter(['infer', 'accept', 'generate', 'migrate']).next, 'import')
  const imported = statusAfter(['infer', 'accept', 'generate', 'migrate', 'import'])
  assert.equal(imported.next, null)
  assert.equal(imported.lastImport, '2026-12-02T11:00:00.000Z')
})

test('a draft from another file does not count for this one, and infer is not pushed once a model exists', () => {
  const status = statusAfter(['infer', 'accept', 'generate', 'migrate'], { draftFrom: 'data/ships/b.json' })
  assert.deepEqual(status.steps[0], { id: 'infer', number: 1, state: 'todo', detail: 'the draft was inferred from data/ships/b.json' })
  assert.equal(status.next, 'import')
})

test('a re-inferred draft is not suggested for accept (manual merge) and does not block import', () => {
  const status = statusAfter(['accept', 'generate', 'migrate', 'import', 'infer'])
  assert.equal(status.steps[1].state, 'changed')
  assert.equal(status.next, null)
})

test('a model newer than the generated file makes generate due and blocks import', () => {
  const status = statusAfter(['infer', 'generate', 'migrate', 'accept'])
  assert.equal(status.next, 'generate')
  assert.equal(status.steps[4].detail, 'run step 3 first')
})

test('import is blocked while the model has no importKey', () => {
  const status = statusAfter(['infer', 'accept', 'generate', 'migrate'], { importKey: null })
  assert.equal(status.steps[4].detail, 'set "importKey" in models/ships.model.json')
})
