import assert from 'node:assert/strict'
import { test } from 'node:test'

import { runMenu } from '../lib/menu.mjs'
import { fakeProbe, ROOT, treeAfter } from './fake-probe.mjs'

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
    prompts: { select: answer('select'), confirm: answer('confirm'), Separator },
    run,
    write: (line) => lines.push(line),
    probe: fakeProbe(tree),
  })
  return { done, asked, commands, lines }
}

const plan = { create: 1, update: 0, unchanged: 0, errors: [], issues: [] }

test('main menu: icons, numbers, disabled reasons and the suggested step as default', async () => {
  const s = session({ tree: treeAfter([]), answers: ['quit'] })
  assert.equal(await s.done, 0)
  const [menu] = s.asked
  assert.equal(menu.message, 'Next step for ships')
  assert.equal(menu.default, 'infer')
  const entries = menu.choices.filter((choice) => !(choice instanceof Separator))
  assert.deepEqual(
    entries.map((choice) => choice.name),
    [
      '• 1 Infer draft model from data/ships (free, local)',
      '– 2 Accept draft as the reviewed model (copies it once)',
      '– 3 Generate Payload collection files (free, local)',
      '– 4 Migrate the database (docker, writes to the DB)',
      '– 5 Import records into Payload (docker, writes to the DB)',
      'Refresh status',
      'Quit',
    ],
  )
  assert.equal(entries[1].disabled, '(run step 1 first)')
  assert.equal(s.lines[0], 'ships: 1 data file · no import key yet · not imported yet')
})

test('import: dry run first, declining writes nothing', async () => {
  const s = session({
    tree: treeAfter(['infer', 'accept', 'generate', 'migrate']),
    answers: ['import', false, 'quit'],
    results: { 'import ships --dry-run': plan },
  })
  await s.done
  assert.equal(s.asked[0].default, 'import')
  assert.deepEqual(s.commands, ['import ships --dry-run'])
  assert.equal(s.asked[1].message, 'Write 1 ships to Payload (1 to create, 0 to update)?')
  assert.equal(s.asked[1].default, false)
  assert.ok(s.lines.includes('Skipped.'))
})

test('import: confirming runs the real import; nothing to write asks nothing', async () => {
  const s = session({
    tree: treeAfter(['infer', 'accept', 'generate', 'migrate']),
    answers: ['import', true, 'quit'],
    results: { 'import ships --dry-run': plan, 'import ships': plan },
  })
  await s.done
  assert.deepEqual(s.commands, ['import ships --dry-run', 'import ships'])

  const unchanged = session({
    tree: treeAfter(['infer', 'accept', 'generate', 'migrate']),
    answers: ['import', 'quit'],
    results: { 'import ships --dry-run': { ...plan, create: 0, unchanged: 1 } },
  })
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
  const s = session({ tree: treeAfter([]), answers: ['infer', 'quit'], results: { 'infer ships': new Error('broken JSON') } })
  assert.equal(await s.done, 0)
  assert.ok(s.lines.includes('Error: broken JSON'))
  assert.equal(s.asked.length, 2)
})

test('without datasets the menu does not open', async () => {
  const s = session({ tree: {}, answers: [] })
  assert.equal(await s.done, 1)
  assert.deepEqual(s.asked, [])
})
