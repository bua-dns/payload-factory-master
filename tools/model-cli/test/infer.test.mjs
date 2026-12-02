import assert from 'node:assert/strict'
import { test } from 'node:test'

import { inferFields, inferModel, suggestImportKey, toFieldName } from '../lib/infer.mjs'

const ship = {
  label: { default: 'HMS Phoebe', en: 'HMS Phoebe', de: '' },
  instance_of: { id: 'Q104843', label: { en: 'cruiser', de: 'Kreuzer' } },
}

test('objects become groups, strings text fields', () => {
  const [label, instanceOf] = inferFields([ship])
  assert.deepEqual(label, {
    name: 'label',
    type: 'group',
    fields: [
      { name: 'default', type: 'text' },
      { name: 'en', type: 'text' },
      { name: 'de', type: 'text' },
    ],
  })
  assert.equal(instanceOf.type, 'group')
})

test('a sub-field "id" is renamed, because Payload drops it silently', () => {
  const [, instanceOf] = inferFields([ship])
  assert.deepEqual(instanceOf.fields[0], { name: 'source_id', custom: { source: 'id' }, type: 'text' })
})

test('invalid characters are replaced and the source key is kept', () => {
  assert.equal(toFieldName('date of birth'), 'date_of_birth')
  assert.equal(toFieldName('1st'), 'f_1st')
  const [field] = inferFields([{ 'date-built': '1890' }])
  assert.deepEqual(field.custom, { source: 'date-built' })
})

test('scalar types, dates, long text and lists', () => {
  const fields = inferFields([
    { n: 3, ok: true, built: '1890-05-01', notes: 'a\nb', tags: ['x', 'y'], crew: [{ name: 'A' }], empty: null },
  ])
  const types = Object.fromEntries(fields.map((field) => [field.name, field.type]))
  assert.deepEqual(types, { n: 'number', ok: 'checkbox', built: 'date', notes: 'textarea', tags: 'text', crew: 'array', empty: 'text' })
  assert.equal(fields.find((field) => field.name === 'tags').hasMany, true)
})

test('fields are merged over several records; conflicting types become json', () => {
  const fields = inferFields([{ a: 'x' }, { a: 2, b: 'only here' }])
  assert.deepEqual(
    fields.map((field) => [field.name, field.type]),
    [
      ['a', 'json'],
      ['b', 'text'],
    ],
  )
})

test('import key: top-level ids first, nested ids never, values must be filled and unique', () => {
  const fields = inferFields([ship])
  assert.equal(suggestImportKey(fields, [ship]), 'label.default')
  const withId = { shub_id: 'S1', ...ship }
  assert.equal(suggestImportKey(inferFields([withId]), [withId]), 'shub_id')
  const twins = [ship, { ...ship }]
  assert.equal(suggestImportKey(inferFields(twins), twins), null)
})

test('inferModel records where the draft came from', () => {
  const model = inferModel('ships', [ship], ['data/ships/a.json'])
  assert.deepEqual(model.inferredFrom, { files: ['data/ships/a.json'], records: 1 })
  assert.equal(model.slug, 'ships')
})
