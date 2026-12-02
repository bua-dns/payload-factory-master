// Infers a draft Payload model (a JSON-serialisable fields array) from sample records.
// Pure functions, no I/O. The draft is meant to be reviewed by a person before use.

import { getPath, toDoc } from './record-map.mjs'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/
const LONG_TEXT = 200
// Dotted field paths that make a good import key, best first. Ids only count at the top level:
// a nested id (instance_of.source_id) identifies a referenced thing, not the record.
const KEY_PATTERNS = [/^[^.]*(^|_)id$/i, /^(slug|key|uuid)$/i, /^(title|name)$/i, /^label\.(default|en)$/i]

function emptyShape() {
  return { kinds: new Set(), props: new Map(), items: null, multiline: false }
}

function kindOf(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'string') return ISO_DATE.test(value) ? 'date' : 'string'
  return typeof value
}

function isLongText(text) {
  return text.includes('\n') || text.length > LONG_TEXT
}

function addValue(shape, value) {
  const kind = kindOf(value)
  shape.kinds.add(kind)
  if (kind === 'string' && isLongText(value)) shape.multiline = true
  if (kind === 'object') addObject(shape, value)
  if (kind === 'array') addArray(shape, value)
}

function addObject(shape, object) {
  for (const [key, value] of Object.entries(object)) {
    if (!shape.props.has(key)) shape.props.set(key, emptyShape())
    addValue(shape.props.get(key), value)
  }
}

function addArray(shape, list) {
  shape.items ??= emptyShape()
  for (const value of list) addValue(shape.items, value)
}

function resolveKind(shape) {
  const kinds = [...shape.kinds].filter((kind) => kind !== 'null')
  if (kinds.length === 0) return 'unknown'
  if (kinds.length === 1) return kinds[0]
  if (kinds.every((kind) => kind === 'string' || kind === 'date')) return 'string'
  return 'mixed'
}

const SCALAR_SPECS = {
  string: (shape) => ({ type: shape.multiline ? 'textarea' : 'text' }),
  date: () => ({ type: 'date' }),
  number: () => ({ type: 'number' }),
  boolean: () => ({ type: 'checkbox' }),
  unknown: () => ({ type: 'text', admin: { description: 'Only empty values seen in the samples' } }),
  mixed: () => ({ type: 'json', admin: { description: 'Mixed value types in the samples' } }),
}

function arraySpec(items) {
  if (!items) return { type: 'json', admin: { description: 'Only empty lists seen in the samples' } }
  const kind = resolveKind(items)
  if (kind === 'object') return { type: 'array', fields: fieldsOf(items) }
  if (kind === 'string' && !items.multiline) return { type: 'text', hasMany: true }
  if (kind === 'number') return { type: 'number', hasMany: true }
  return { type: 'json' }
}

function fieldSpec(shape) {
  const kind = resolveKind(shape)
  if (kind === 'object') return { type: 'group', fields: fieldsOf(shape) }
  if (kind === 'array') return arraySpec(shape.items)
  return SCALAR_SPECS[kind](shape)
}

// Names Payload treats specially. A sub-field "id" inside a group gets no column at all (its value is
// silently dropped), and top-level ones collide with Payload's own fields.
const RESERVED_NAMES = { id: 'source_id', createdAt: 'source_createdAt', updatedAt: 'source_updatedAt', _status: 'source_status' }

export function toFieldName(key) {
  if (RESERVED_NAMES[key]) return RESERVED_NAMES[key]
  const name = key.replace(/[^A-Za-z0-9_]/g, '_')
  return /^[0-9]/.test(name) ? `f_${name}` : name
}

function namedField(key, shape) {
  const name = toFieldName(key)
  const source = name === key ? {} : { custom: { source: key } }
  return { name, ...source, ...fieldSpec(shape) }
}

function fieldsOf(shape) {
  return [...shape.props].map(([key, child]) => namedField(key, child))
}

/** Dotted paths of text fields reachable through groups (not through arrays). */
export function textPaths(fields, prefix = '') {
  return fields.flatMap((field) => {
    const path = `${prefix}${field.name}`
    if (field.type === 'group') return textPaths(field.fields, `${path}.`)
    return field.type === 'text' && !field.hasMany ? [path] : []
  })
}

function isUsableKey(path, docs) {
  const values = docs.map((doc) => getPath(doc, path))
  const allFilled = values.every((value) => typeof value === 'string' && value !== '')
  return allFilled && new Set(values).size === values.length
}

/** Best import key: a text path that is filled and unique in every sample, or null. */
export function suggestImportKey(fields, records) {
  const docs = records.map((record) => toDoc(fields, record).doc)
  const paths = textPaths(fields)
  for (const pattern of KEY_PATTERNS) {
    const match = paths.find((path) => pattern.test(path) && isUsableKey(path, docs))
    if (match) return match
  }
  return null
}

export function inferFields(records) {
  const root = emptyShape()
  for (const record of records) addObject(root, record)
  return fieldsOf(root)
}

/**
 * @param {string} slug collection slug
 * @param {object[]} records sample records
 * @param {string[]} files the sample files the records came from (for the draft's header)
 */
export function inferModel(slug, records, files) {
  const fields = inferFields(records)
  return {
    slug,
    importKey: suggestImportKey(fields, records),
    inferredFrom: { files, records: records.length },
    fields,
  }
}
