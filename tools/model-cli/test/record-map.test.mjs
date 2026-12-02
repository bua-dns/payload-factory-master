import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getPath, matchesStored, planAction, toDoc } from '../lib/record-map.mjs'

const fields = [
  { name: 'label', type: 'group', fields: [{ name: 'en', type: 'text' }, { name: 'de', type: 'text' }] },
  { name: 'ref', type: 'group', fields: [{ name: 'source_id', custom: { source: 'id' }, type: 'text' }] },
  { name: 'tags', type: 'text', hasMany: true },
  { name: 'built', type: 'date' },
]

test('maps source keys, normalises whitespace, empty strings become null', () => {
  const { doc, issues } = toDoc(fields, { label: { en: ' HMNB  Devonport ', de: '' }, ref: { id: 'Q1' }, tags: ['a', ''], built: '1890-05-01' })
  assert.deepEqual(doc, {
    label: { en: 'HMNB Devonport', de: null },
    ref: { source_id: 'Q1' },
    tags: ['a'],
    built: '1890-05-01T00:00:00.000Z',
  })
  assert.deepEqual(issues, [])
})

test('missing values give empty groups and lists', () => {
  const { doc } = toDoc(fields, {})
  assert.deepEqual(doc, { label: { en: null, de: null }, ref: { source_id: null }, tags: [], built: null })
})

test('keys outside the model and type mismatches are reported, not written', () => {
  const { doc, issues } = toDoc(fields, { label: 'flat', extra: 1, built: 'not a date' })
  assert.deepEqual(doc.label, { en: null, de: null })
  assert.equal(doc.built, null)
  assert.deepEqual(issues, ['label: expected an object', 'built: value does not fit field type "date"', 'extra: not in the model (ignored)'])
})

test('getPath follows dotted paths', () => {
  assert.equal(getPath({ a: { b: 'x' } }, 'a.b'), 'x')
  assert.equal(getPath({ a: null }, 'a.b'), undefined)
})

test('matchesStored ignores fields Payload adds and treats null, missing and [] alike', () => {
  const stored = { id: 7, createdAt: 'x', label: { en: 'A', de: null }, tags: null, rows: [{ id: 'r1', v: 1 }] }
  assert.equal(matchesStored({ label: { en: 'A', de: null }, tags: [], rows: [{ v: 1 }] }, stored), true)
  assert.equal(matchesStored({ label: { en: 'B' } }, stored), false)
  assert.equal(matchesStored({ rows: [{ v: 1 }, { v: 2 }] }, stored), false)
})

test('planAction: create, unchanged, update, ambiguous key', () => {
  assert.deepEqual(planAction({ a: 1 }, []), { action: 'create' })
  assert.deepEqual(planAction({ a: 1 }, [{ id: 3, a: 1 }]), { action: 'unchanged', id: 3 })
  assert.deepEqual(planAction({ a: 1 }, [{ id: 3, a: 2 }]), { action: 'update', id: 3 })
  assert.equal(planAction({ a: 1 }, [{ id: 3 }, { id: 4 }]).action, 'error')
})
