// Compares two models field by field, so a re-inferred draft can be merged into a reviewed model by hand.

function fieldTypes(fields, prefix = '') {
  return fields.flatMap((field) => {
    const path = `${prefix}${field.name}`
    const type = field.hasMany ? `${field.type} (hasMany)` : field.type
    const own = [[path, type]]
    if (!Array.isArray(field.fields)) return own
    const childPrefix = field.type === 'array' ? `${path}[].` : `${path}.`
    return [...own, ...fieldTypes(field.fields, childPrefix)]
  })
}

/**
 * @returns {{ onlyInDraft: string[], onlyInModel: string[], typeChanged: string[] }}
 */
export function compareModels(draft, model) {
  const draftTypes = new Map(fieldTypes(draft.fields))
  const modelTypes = new Map(fieldTypes(model.fields))
  const onlyInDraft = [...draftTypes.keys()].filter((path) => !modelTypes.has(path))
  const onlyInModel = [...modelTypes.keys()].filter((path) => !draftTypes.has(path))
  const typeChanged = [...draftTypes]
    .filter(([path, type]) => modelTypes.has(path) && modelTypes.get(path) !== type)
    .map(([path, type]) => `${path}: model ${modelTypes.get(path)}, draft ${type}`)
  return { onlyInDraft, onlyInModel, typeChanged }
}
