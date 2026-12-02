import assert from 'node:assert/strict'
import { test } from 'node:test'

import { runMenu } from '../lib/menu.mjs'
import { fakeProbe, FILE, ROOT, treeAfter } from './fake-probe.mjs'

class Separator {}

/** Scripted session: answers come from a queue; every prompt config and command is recorded. */
function session({ tree, answers, results = {} }) {
  const queue = [...answers]
  const asked = []
  const commands = []
  const lines = []
  const answer = (kind) => async (config) => {
    asked.push({ kind, ...config })
    if (queue.length === 0) throw new Error(`no scripted answer for "${config.message}"`)
    return queue.shift()
  }
  const run = async (argv, emit) => {
    commands.push(argv.join(' '))
    const result = results[argv.join(' ')]
    if (result instanceof Error) throw result
    emit(result ?? {})
    return 0
  }
  const done = runMenu({
    root: ROOT,
    prompts: { select: answer('select'), input: answer('input'), confirm: answer('confirm'), Separator },
    run,
    write: (line) => lines.push(line),
    probe: fakeProbe(tree),
  })
  return { done, asked, commands, lines }
}

const entries = (prompt) => prompt.choices.filter((choice) => !(choice instanceof Separator))
const plan = { create: 1, update: 0, unchanged: 0, errors: [], issues: [] }
const DRY_RUN = `import ${FILE} --slug ships --dry-run`
const migrated = () => treeAfter(['infer', 'accept', 'generate', 'migrate'])

test('new file: asks for the collection (folder name as default), then shows the steps', async () => {
  const s = session({ tree: treeAfter([]), answers: ['ships', 'quit'] })
  assert.equal(await s.done, 0)
  const [slug, menu] = s.asked
  assert.deepEqual({ kind: slug.kind, message: slug.message, default: slug.default }, { kind: 'input', message: `Collection for ${FILE}`, default: 'ships' })
  assert.equal(slug.validate('ships'), true)
  assert.match(slug.validate('Bad Name'), /lowercase letters/)
  assert.equal(menu.message, 'Next step')
  assert.equal(menu.default, 'infer')
  assert.deepEqual(
    entries(menu).map((choice) => choice.name),
    [
      '• 1 Infer a draft model for "ships" from this file (free, local)',
      '– 2 Accept draft as the reviewed model (copies it once)',
      '– 3 Generate Payload collection files (free, local)',
      '– 4 Migrate the database (docker, writes to the DB)',
      `– 5 Import this file's records into "ships" (docker, writes to the DB)`,
      'Change the collection (now "ships") →',
      'Refresh status',
      'Quit',
    ],
  )
  assert.equal(entries(menu)[1].disabled, '(run step 1 first)')
  assert.equal(s.lines[0], `${FILE} → ships · no import key yet · not imported yet`)
})

test('several files: newest first and preselected; a known collection is not asked for', async () => {
  const tree = { ...migrated(), [`${ROOT}/data/ports.json`]: { mtime: 5 }, [`${ROOT}/data/ships/old/b.json`]: { mtime: 0 } }
  const s = session({ tree, answers: [FILE, 'quit'] })
  await s.done
  const [pick, menu] = s.asked
  assert.equal(pick.message, 'Data file')
  assert.deepEqual(
    pick.choices.map((choice) => choice.name),
    ['data/ports.json (newest)', FILE, 'data/ships/old/b.json'],
  )
  assert.equal(pick.default, 'data/ports.json')
  assert.equal(menu.message, 'Next step') // models/ships.model.json exists, so no slug question
  assert.ok(entries(menu).some((choice) => choice.value === 'file'))
})

test('change the collection: current slug is the default', async () => {
  const s = session({ tree: migrated(), answers: ['slug', 'vessels', 'quit'] })
  await s.done
  assert.equal(s.asked[1].default, 'ships')
  assert.ok(s.lines.at(-1).startsWith(`${FILE} → vessels`))
})

test('import: dry run first, declining writes nothing', async () => {
  const s = session({ tree: migrated(), answers: ['import', false, 'quit'], results: { [DRY_RUN]: plan } })
  await s.done
  assert.equal(s.asked[0].default, 'import')
  assert.deepEqual(s.commands, [DRY_RUN])
  assert.equal(s.asked[1].message, `Write 1 records from ${FILE} to "ships" (1 to create, 0 to update)?`)
  assert.equal(s.asked[1].default, false)
  assert.ok(s.lines.includes('Skipped.'))
})

test('import: confirming runs the real import; nothing to write asks nothing', async () => {
  const s = session({ tree: migrated(), answers: ['import', true, 'quit'], results: { [DRY_RUN]: plan, [`import ${FILE} --slug ships`]: plan } })
  await s.done
  assert.deepEqual(s.commands, [DRY_RUN, `import ${FILE} --slug ships`])

  const unchanged = session({ tree: migrated(), answers: ['import', 'quit'], results: { [DRY_RUN]: { ...plan, create: 0, unchanged: 1 } } })
  await unchanged.done
  assert.ok(unchanged.lines.includes('Nothing to write (1 unchanged).'))
})

test('migrate asks first with no as default', async () => {
  const s = session({ tree: treeAfter(['infer', 'accept', 'generate']), answers: ['migrate', false, 'quit'] })
  await s.done
  assert.deepEqual(s.asked[1], { kind: 'confirm', message: 'Create and apply a migration on the test database?', default: false })
  assert.deepEqual(s.commands, [])
})

test('a changed draft disables accept and offers compare', async () => {
  const s = session({
    tree: treeAfter(['accept', 'generate', 'migrate', 'import', 'infer']),
    answers: ['compare', 'quit'],
    results: { 'compare ships': { onlyInDraft: ['a.b'], onlyInModel: [], typeChanged: [] } },
  })
  await s.done
  const accept = s.asked[0].choices.find((choice) => choice.value === 'accept')
  assert.equal(accept.disabled, '(draft changed: compare and merge by hand)')
  assert.equal(s.asked[0].default, 'quit')
  assert.ok(s.lines.some((line) => line.includes('+ only in draft: a.b')))
})

test('a failing step prints the error and returns to the menu', async () => {
  const s = session({ tree: treeAfter([]), answers: ['ships', 'infer', 'quit'], results: { [`infer ${FILE} --slug ships`]: new Error('broken JSON') } })
  assert.equal(await s.done, 0)
  assert.ok(s.lines.includes('Error: broken JSON'))
  assert.equal(s.asked.length, 3)
})

test('without data files the menu does not open', async () => {
  const s = session({ tree: {}, answers: [] })
  assert.equal(await s.done, 1)
  assert.deepEqual(s.asked, [])
})
