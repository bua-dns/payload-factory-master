// Runs inside the payload container: pnpm payload run tools/model-cli/container/import-run.ts <data file> <slug> plan|write
// Started by "model-cli import"; prints one result line (RESULT_MARKER + JSON) for the host.
import { getPayload, type CollectionSlug } from 'payload'

import config from '../../../src/payload.config'
import { PROJECT_ROOT, readModel, readRecords } from '../lib/model-files.mjs'
import { IMPORT_KEY_FIELD, planImport, RESULT_MARKER, summarize } from '../lib/import-plan.mjs'

type PlanRow = { action: 'create' | 'update' | 'unchanged' | 'error'; id?: number | string; doc?: Record<string, unknown> }

const [file, slug, mode = 'plan'] = process.argv.slice(2)

async function run() {
  const validArgs = [file, slug].every(Boolean) && ['plan', 'write'].includes(mode)
  if (!validArgs) throw new Error('usage: import-run.ts <data file> <slug> plan|write')
  const payload = await getPayload({ config })
  const collection = slug as CollectionSlug
  const model = readModel(PROJECT_ROOT, slug)
  const entries = readRecords(PROJECT_ROOT, file)

  const findByKey = async (key: string) => {
    const found = await payload.find({
      collection,
      where: { [IMPORT_KEY_FIELD]: { equals: key } },
      limit: 2,
      depth: 0,
      pagination: false,
    })
    return found.docs
  }
  const plan = await planImport(model, entries, findByKey)

  if (mode === 'write') {
    for (const row of plan.rows as PlanRow[]) {
      // the document's shape comes from the model at runtime, so it cannot match a generated type statically
      const data = row.doc as never
      if (row.action === 'create') await payload.create({ collection, data, depth: 0 })
      if (row.action === 'update' && row.id !== undefined) await payload.update({ collection, id: row.id, data, depth: 0 })
    }
  }
  return { file, ...summarize(slug, mode, plan) }
}

// Top-level await: "payload run" exits as soon as the import of this module resolves.
try {
  const result = await run()
  console.log(RESULT_MARKER + JSON.stringify(result))
  process.exit(0)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
