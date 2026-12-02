// Maps a source record (sample JSON) onto a Payload document shaped by a model's fields,
// and compares planned documents with what Payload returns. Pure functions, no I/O.

const INVALID = Symbol('invalid')

export function sourceKey(field) {
  return field.custom?.source ?? field.name
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Trims, collapses runs of whitespace; empty becomes null. */
export function normalizeLine(value) {
  const text = value.replace(/\s+/g, ' ').trim()
  return text === '' ? null : text
}

/** Trims only (keeps line breaks); empty becomes null. */
export function normalizeBlock(value) {
  const text = value.trim()
  return text === '' ? null : text
}

function toText(value) {
  if (typeof value === 'string') return normalizeLine(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return INVALID
}

function toTextList(value) {
  const items = Array.isArray(value) ? value : [value]
  const texts = items.map(toText)
  if (texts.includes(INVALID)) return INVALID
  return texts.filter((text) => text !== null)
}

function toNumber(value) {
  if (typeof value === 'number') return value
  const isNumeric = typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))
  return isNumeric ? Number(value) : INVALID
}

function toDate(value) {
  if (typeof value !== 'string') return INVALID
  if (value.trim() === '') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? INVALID : date.toISOString()
}

const SCALAR_CONVERTERS = {
  text: (field, value) => (field.hasMany ? toTextList(value) : toText(value)),
  textarea: (_field, value) => (typeof value === 'string' ? normalizeBlock(value) : INVALID),
  number: (field, value) => (field.hasMany ? listOf(value, toNumber) : toNumber(value)),
  checkbox: (_field, value) => (typeof value === 'boolean' ? value : INVALID),
  date: (_field, value) => toDate(value),
  json: (_field, value) => value,
}

function listOf(value, convert) {
  const items = (Array.isArray(value) ? value : [value]).map(convert)
  return items.includes(INVALID) ? INVALID : items
}

function emptyValue(field) {
  if (field.type === 'array' || field.hasMany) return []
  if (field.type === 'group') return mapObject(field.fields, {}, '', [])
  return null
}

function mapValue(field, value, path, issues) {
  if (value === undefined || value === null) return emptyValue(field)
  if (field.type === 'group') {
    if (isPlainObject(value)) return mapObject(field.fields, value, `${path}.`, issues)
    issues.push(`${path}: expected an object`)
    return emptyValue(field)
  }
  if (field.type === 'array') return mapArray(field, value, path, issues)
  const convert = SCALAR_CONVERTERS[field.type]
  if (!convert) {
    issues.push(`${path}: field type "${field.type}" is not supported by the importer`)
    return null
  }
  const converted = convert(field, value)
  if (converted !== INVALID) return converted
  issues.push(`${path}: value does not fit field type "${field.type}"`)
  return emptyValue(field)
}

function mapArray(field, value, path, issues) {
  if (!Array.isArray(value)) {
    issues.push(`${path}: expected a list`)
    return []
  }
  return value.map((item, index) => {
    const itemPath = `${path}[${index}]`
    if (isPlainObject(item)) return mapObject(field.fields, item, `${itemPath}.`, issues)
    issues.push(`${itemPath}: expected an object`)
    return mapObject(field.fields, {}, `${itemPath}.`, issues)
  })
}

function mapObject(fields, object, prefix, issues) {
  const doc = {}
  const known = new Set()
  for (const field of fields) {
    const key = sourceKey(field)
    known.add(key)
    doc[field.name] = mapValue(field, object[key], `${prefix}${key}`, issues)
  }
  for (const key of Object.keys(object)) {
    if (!known.has(key)) issues.push(`${prefix}${key}: not in the model (ignored)`)
  }
  return doc
}

/**
 * @returns {{ doc: object, issues: string[] }} the document for Payload and what did not fit
 */
export function toDoc(fields, record) {
  const issues = []
  if (!isPlainObject(record)) return { doc: null, issues: ['record is not an object'] }
  const doc = mapObject(fields, record, '', issues)
  return { doc, issues }
}

export function getPath(object, dottedPath) {
  return dottedPath.split('.').reduce((value, key) => (isPlainObject(value) ? value[key] : undefined), object)
}

function isBlank(value) {
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0)
}

/**
 * True if every value the import would write already equals the stored one.
 * Ignores what Payload adds itself (ids of array rows, timestamps, fields outside the model).
 */
export function matchesStored(planned, stored) {
  if (isBlank(planned) && isBlank(stored)) return true
  if (Array.isArray(planned)) {
    return Array.isArray(stored) && planned.length === stored.length && planned.every((item, i) => matchesStored(item, stored[i]))
  }
  if (isPlainObject(planned)) {
    const storedObject = isPlainObject(stored) ? stored : {}
    return Object.keys(planned).every((key) => matchesStored(planned[key], storedObject[key]))
  }
  return planned === stored
}

/** Decides create / update / unchanged for one planned document. */
export function planAction(doc, matches) {
  if (matches.length > 1) return { action: 'error', message: `key matches ${matches.length} documents` }
  if (matches.length === 0) return { action: 'create' }
  const [stored] = matches
  return { action: matchesStored(doc, stored) ? 'unchanged' : 'update', id: stored.id }
}
