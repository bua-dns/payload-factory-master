import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { main } from '../lib/app.mjs'
import { RESULT_MARKER } from '../lib/import-plan.mjs'
import { importStampPath, resolveDataFile, slugFor } from '../lib/model-files.mjs'

const FILE = 'data/ships/sample-01.json'

function tempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-cli-'))
  fs.mkdirSync(path.join(root, 'data', 'ships'), { recursive: true })
  fs.mkdirSync(path.join(root, 'src', 'migrations'), { recursive: true })
  const ship = { label: { default: 'HMS Phoebe', en: 'HMS Phoebe' }, vessel_class: { id: 'Q1' } }
  fs.writeFileSync(path.join(root, FILE), JSON.stringify(ship))
  fs.writeFileSync(path.join(root, 'data', 'Port List.json'), JSON.stringify([{ name: 'Kiel' }, { name: 'Hull' }]))
  return root
}

async function cli(root, argv, exec) {
  let result
  const code = await main(argv, { root, exec, emit: (value) => (result = value) })
  return { code, result }
}

test('collection slug: folder name, else file name', () => {
  assert.equal(slugFor('data/ships/sample-01.json'), 'ships')
  assert.equal(slugFor('data/archive/Vessel Classes/x.json'), 'vessel-classes')
  assert.equal(slugFor('data/Port List.json'), 'port-list')
  assert.equal(slugFor('data/2024.json'), 'records')
})

test('data file arguments may be given relative to the project or to data/', () => {
  const root = tempProject()
  assert.equal(resolveDataFile(root, 'ships/sample-01.json'), FILE)
  assert.equal(resolveDataFile(root, FILE), FILE)
  assert.throws(() => resolveDataFile(root, 'package.json'), /no such file under data\//)
})

test('status lists every data file with its suggested collection', async () => {
  const root = tempProject()
  const { result } = await cli(root, ['status'])
  assert.deepEqual(
    result.files.map((each) => [each.file, each.slug, each.next]).sort(),
    [
      ['data/Port List.json', 'port-list', 'infer'],
      [FILE, 'ships', 'infer'],
    ],
  )
})

test('infer from any file (array = several records), --slug overrides the collection', async () => {
  const root = tempProject()
  const ports = await cli(root, ['infer', 'Port List.json'])
  assert.deepEqual(ports.result, { draft: 'models/port-list.draft.json', records: 2, fields: 1, importKey: 'name' })
  const vessels = await cli(root, ['infer', FILE, '--slug', 'vessels'])
  assert.equal(vessels.result.draft, 'models/vessels.draft.json')
  await assert.rejects(cli(root, ['infer', FILE, '--slug', 'Bad']), /invalid collection slug/)
})

test('infer, accept (once), generate write the expected files', async () => {
  const root = tempProject()
  await cli(root, ['infer', FILE])
  assert.equal((await cli(root, ['accept', 'ships'])).result.model, 'models/ships.model.json')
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
  assert.deepEqual(calls, ['pnpm payload migrate:create ships --skip-empty', 'pnpm payload migrate', 'pnpm generate:types', 'pnpm generate:importmap'])
  assert.deepEqual(result.created, ['src/migrations/20261202_000000_ships.ts'])
  assert.ok(fs.existsSync(path.join(root, '.model-runs/migrate.json')))
})

test('migrate stops at the first failing container command', async () => {
  const root = tempProject()
  const exec = async () => ({ code: 1, stdout: '' })
  await assert.rejects(cli(root, ['migrate'], exec), /migrate:create model --skip-empty" failed .*exit 1/)
  assert.equal(fs.existsSync(path.join(root, '.model-runs/migrate.json')), false)
})

test('import passes file and collection to the container; only a clean write leaves a stamp', async () => {
  const root = tempProject()
  await cli(root, ['infer', FILE])
  await cli(root, ['accept', 'ships'])
  const summary = { slug: 'ships', total: 1, create: 1, update: 0, unchanged: 0, errors: [], issues: [] }
  const calls = []
  const exec = async (args) => {
    calls.push(args.slice(-3).join(' '))
    return { code: 0, stdout: `log line\n${RESULT_MARKER}${JSON.stringify(summary)}\n` }
  }
  const stamp = importStampPath(root, 'ships', FILE)
  assert.equal((await cli(root, ['import', FILE, '--dry-run'], exec)).result.create, 1)
  assert.equal(fs.existsSync(stamp), false)
  await cli(root, ['import', FILE], exec)
  assert.deepEqual(calls, [`${FILE} ships plan`, `${FILE} ships write`])
  assert.equal(JSON.parse(fs.readFileSync(stamp, 'utf8')).create, 1)
  await assert.rejects(cli(root, ['import', 'Port List.json'], exec), /no reviewed model: models\/port-list.model.json/)
})

test('unknown command prints usage and fails; --help succeeds', async () => {
  const root = tempProject()
  assert.equal((await cli(root, ['nope'])).code, 1)
  assert.equal((await cli(root, ['status', '--help'])).code, 0)
})

test('--project <name> works on that instance; an unknown name fails', async () => {
  const projectsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-'))
  const root = tempProject()
  const instance = path.join(projectsDir, 'demo')
  fs.cpSync(root, instance, { recursive: true })
  fs.writeFileSync(path.join(instance, 'instance.json'), JSON.stringify({ name: 'demo', appPort: 3101, dbPort: 5434 }))
  let result
  const code = await main(['status', '--project', 'demo'], { projectsDir, emit: (value) => (result = value) })
  assert.equal(code, 0)
  assert.equal(result.files.length, 2)
  await assert.rejects(main(['status', '--project', 'nope'], { projectsDir, emit: () => {} }), /no project instance "nope"/)
})

test('new passes name and data to the factory and starts unless --no-up; a failed start names the folder', async () => {
  const calls = []
  const factory = {
    create: async (options) => (calls.push(['create', options]), { name: options.name, root: '/p/demo' }),
    start: async () => (calls.push(['start']), { started: true }),
    list: () => [],
  }
  let result
  await main(['new', 'demo', '--data', 'data/ships', '--no-up'], { factory, emit: (value) => (result = value) })
  assert.deepEqual(calls, [['create', { name: 'demo', data: ['data/ships'] }]])
  assert.equal(result.started, false)

  await main(['new', 'demo'], { factory, emit: (value) => (result = value) })
  assert.equal(result.started, true)

  factory.start = async () => {
    throw new Error('"docker compose up -d" failed')
  }
  await assert.rejects(main(['new', 'demo'], { factory, emit: () => {} }), /instance created in \/p\/demo, but starting it failed/)
})
