import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { main } from '../lib/app.mjs'
import { RESULT_MARKER } from '../lib/import-plan.mjs'

function tempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-cli-'))
  fs.mkdirSync(path.join(root, 'data', 'ships'), { recursive: true })
  fs.mkdirSync(path.join(root, 'src', 'migrations'), { recursive: true })
  const ship = { label: { default: 'HMS Phoebe', en: 'HMS Phoebe' }, vessel_class: { id: 'Q1' } }
  fs.writeFileSync(path.join(root, 'data', 'ships', 'sample-01.json'), JSON.stringify(ship))
  return root
}

async function cli(root, argv, exec) {
  let result
  const code = await main(argv, { root, exec, emit: (value) => (result = value) })
  return { code, result }
}

test('infer, accept (once), generate write the expected files', async () => {
  const root = tempProject()
  const inferred = await cli(root, ['infer', 'ships'])
  assert.deepEqual(inferred.result, { draft: 'models/ships.draft.json', records: 1, fields: 2, importKey: 'label.default' })

  assert.equal((await cli(root, ['accept'])).result.model, 'models/ships.model.json') // slug resolved: only one dataset
  await assert.rejects(cli(root, ['accept', 'ships']), /exists\. Run "compare ships"/)
  const draft = path.join(root, 'models/ships.draft.json')
  fs.utimesSync(draft, new Date(2000, 0, 1), new Date(2000, 0, 1))
  assert.equal((await cli(root, ['accept', 'ships', '--force'])).result.replaced, true)
  const modelTime = fs.statSync(path.join(root, 'models/ships.model.json')).mtimeMs
  assert.ok(modelTime > fs.statSync(draft).mtimeMs, 'the accepted model is newer than the draft')

  const generated = await cli(root, ['generate'])
  assert.deepEqual(generated.result.written, ['src/collections/generated/Ships.ts', 'src/collections/generated/index.ts'])
  assert.match(fs.readFileSync(path.join(root, 'src/collections/generated/Ships.ts'), 'utf8'), /"name": "source_id"/)
})

test('migrate runs the four container commands and stamps the run', async () => {
  const root = tempProject()
  const calls = []
  const exec = async (args) => {
    calls.push(args.join(' '))
    if (args[2] === 'migrate:create') fs.writeFileSync(path.join(root, 'src/migrations/20261202_000000_ships.ts'), '')
    return { code: 0, stdout: '' }
  }
  const { result } = await cli(root, ['migrate', '--name', 'ships'], exec)
  assert.deepEqual(calls, [
    'pnpm payload migrate:create ships --skip-empty',
    'pnpm payload migrate',
    'pnpm generate:types',
    'pnpm generate:importmap',
  ])
  assert.deepEqual(result.created, ['src/migrations/20261202_000000_ships.ts'])
  assert.ok(fs.existsSync(path.join(root, '.model-runs/migrate.json')))
})

test('migrate stops at the first failing container command', async () => {
  const root = tempProject()
  const exec = async () => ({ code: 1, stdout: '' })
  await assert.rejects(cli(root, ['migrate'], exec), /migrate:create model --skip-empty" failed .*exit 1/)
  assert.equal(fs.existsSync(path.join(root, '.model-runs/migrate.json')), false)
})

test('import: dry run leaves no stamp, a clean write does', async () => {
  const root = tempProject()
  await cli(root, ['infer', 'ships'])
  await cli(root, ['accept', 'ships'])
  const summary = { slug: 'ships', total: 1, create: 1, update: 0, unchanged: 0, errors: [], issues: [] }
  const calls = []
  const exec = async (args) => {
    calls.push(args.slice(-2).join(' '))
    return { code: 0, stdout: `log line\n${RESULT_MARKER}${JSON.stringify(summary)}\n` }
  }
  const stamp = path.join(root, '.model-runs/ships/import.json')
  assert.equal((await cli(root, ['import', 'ships', '--dry-run'], exec)).result.create, 1)
  assert.equal(fs.existsSync(stamp), false)
  await cli(root, ['import', 'ships'], exec)
  assert.deepEqual(calls, ['ships plan', 'ships write'])
  assert.equal(JSON.parse(fs.readFileSync(stamp, 'utf8')).create, 1)
})

test('unknown command prints usage and fails; --help succeeds', async () => {
  const root = tempProject()
  assert.equal((await cli(root, ['nope'])).code, 1)
  assert.equal((await cli(root, ['status', '--help'])).code, 0)
})
