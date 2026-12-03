import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { choosePorts, createInstance, dataTarget } from '../lib/factory.mjs'
import { listInstances, projectRootFor } from '../lib/projects.mjs'
import { BASE_MIGRATION, isTemplateFile, personalizeCompose, renderEnv, renderMigrationsIndex } from '../lib/template.mjs'

const COMPOSE = `name: payload-cms-tester

services:
  payload:
    volumes:
      - .:/home/node/app
      - pnpm_store:/pnpm-store
    working_dir: /home/node/app/
`

/** A minimal master checkout: committed template files, the ships demo and the CLI. */
const MASTER_FILES = {
  'docker-compose.yml': COMPOSE,
  'package.json': JSON.stringify({ name: 'payload-cms-tester', scripts: { dev: 'next dev', model: 'node tools/model-cli/cli.mjs' } }),
  '.env.example': 'DATABASE_URL=postgres://payload:payload@db:5432/payload\nPAYLOAD_SECRET=CHANGE_ME\nAPP_PORT=3100\nDB_PORT=5433\n',
  '.gitignore': '.env\n/.model-runs/\n',
  'README.md': '# master readme\n',
  'src/payload.config.ts': 'export default {}\n',
  'src/payload-types.ts': '// ships types\n',
  [`src/migrations/${BASE_MIGRATION}.ts`]: '// initial\n',
  [`src/migrations/${BASE_MIGRATION}.json`]: '{}\n',
  'src/migrations/20261202_114421_ships.ts': '// ships\n',
  'src/migrations/index.ts': '// three migrations\n',
  'src/collections/generated/Ships.ts': '// ships\n',
  'src/collections/generated/index.ts': '// [Ships]\n',
  'data/ships/sample-01.json': '{"label":{"en":"HMS Phoebe"}}',
  'models/ships.model.json': '{}',
  'tools/model-cli/cli.mjs': '// cli\n',
}

function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd, encoding: 'utf8' })
}

function tempWorkspace() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-'))
  const masterRoot = path.join(base, '__master')
  for (const [file, text] of Object.entries(MASTER_FILES)) {
    fs.mkdirSync(path.dirname(path.join(masterRoot, file)), { recursive: true })
    fs.writeFileSync(path.join(masterRoot, file), text)
  }
  git(masterRoot, ['init', '-q', '-b', 'main'])
  git(masterRoot, ['add', '-A'])
  git(masterRoot, ['commit', '-q', '-m', 'master'])
  fs.writeFileSync(path.join(masterRoot, '.env'), 'APP_PORT=3100\n') // local, uncommitted: must not travel
  return { masterRoot, projectsDir: path.join(base, 'projects') }
}

const freeAll = async () => true
const create = (workspace, options = {}) =>
  createInstance({ ...workspace, git, isFree: freeAll, now: () => new Date('2026-12-03T10:00:00Z'), name: 'demo', ...options })

test('template: master minus demo, CLI, README and all migrations after the base one', () => {
  assert.equal(isTemplateFile('src/payload.config.ts'), true)
  assert.equal(isTemplateFile(`src/migrations/${BASE_MIGRATION}.json`), true)
  for (const file of ['data/ships/a.json', 'models/ships.model.json', 'tools/model-cli/cli.mjs', 'README.md',
    'src/collections/generated/Ships.ts', 'src/migrations/20261202_114421_ships.ts', 'src/migrations/index.ts']) {
    assert.equal(isTemplateFile(file), false, file)
  }
})

test('compose: own project name and the model-cli mount; a changed master compose fails loudly', () => {
  const text = personalizeCompose(COMPOSE, 'demo')
  assert.match(text, /^name: payload-demo$/m)
  assert.match(text, /- pnpm_store:\/pnpm-store\n.*\n\s+- \$\{MODEL_CLI_DIR\}:\/home\/node\/app\/tools\/model-cli:ro/)
  assert.throws(() => personalizeCompose('services: {}\n', 'demo'), /cannot find/)
})

test('env: keys replaced in place, missing keys appended', () => {
  const env = renderEnv('A=1\nPAYLOAD_SECRET=CHANGE_ME\n', { PAYLOAD_SECRET: 'x', DB_PORT: 5434 })
  assert.equal(env, 'A=1\nPAYLOAD_SECRET=x\nDB_PORT=5434\n')
})

test('migrations index lists exactly the given migrations', () => {
  const text = renderMigrationsIndex([BASE_MIGRATION])
  assert.match(text, new RegExp(`name: '${BASE_MIGRATION}'`))
  assert.doesNotMatch(text, /ships/)
})

test('ports: one above the highest in use, skipping busy host ports', async () => {
  const { masterRoot } = tempWorkspace()
  const instances = [{ appPort: 3101, dbPort: 5434 }]
  assert.deepEqual(await choosePorts({ masterRoot, instances, isFree: freeAll }), { app: 3102, db: 5435 })
  const busy = new Set([3102, 3103])
  assert.deepEqual(await choosePorts({ masterRoot, instances, isFree: async (port) => !busy.has(port) }), { app: 3104, db: 5435 })
})

test('data paths: under master data/ they keep their place, elsewhere they keep their name', () => {
  const master = path.resolve('/m')
  assert.equal(dataTarget(master, path.resolve('/m/data/ships')), 'ships')
  assert.equal(dataTarget(master, path.resolve('/m/data/ships/a.json')), path.join('ships', 'a.json'))
  assert.equal(dataTarget(master, path.resolve('/elsewhere/ports')), 'ports')
})

test('new: a personalized, committed instance without the demo', async () => {
  const workspace = tempWorkspace()
  const created = await create(workspace, { data: [path.join(workspace.masterRoot, 'data', 'ships')] })
  const root = path.join(workspace.projectsDir, 'demo')
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
  const exists = (file) => fs.existsSync(path.join(root, file))

  assert.equal(created.root, root)
  assert.deepEqual([created.appPort, created.dbPort], [3101, 5434])
  assert.equal(created.admin, 'http://localhost:3101/admin')
  assert.deepEqual(created.data, ['data/ships'])
  assert.ok(exists('data/ships/sample-01.json'))

  for (const gone of ['models/ships.model.json', 'tools/model-cli/cli.mjs', 'src/collections/generated/Ships.ts', 'src/migrations/20261202_114421_ships.ts']) {
    assert.equal(exists(gone), false, gone)
  }
  assert.ok(exists(`src/migrations/${BASE_MIGRATION}.ts`))
  assert.match(read('src/collections/generated/index.ts'), /generatedCollections: CollectionConfig\[\] = \[\]/)
  assert.match(read('docker-compose.yml'), /^name: payload-demo$/m)
  assert.match(read('README.md'), /Payload-Instanz „demo“/)

  const env = read('.env')
  assert.match(env, /^APP_PORT=3101$/m)
  assert.match(env, /^DB_PORT=5434$/m)
  assert.match(env, /^MODEL_CLI_DIR=\.\.\/\.\.\/__master\/tools\/model-cli$/m)
  assert.match(env, /^PAYLOAD_SECRET=[0-9a-f]{64}$/m)
  assert.equal(JSON.parse(read('package.json')).scripts.model, 'node ../../__master/tools/model-cli/cli.mjs')

  const committed = git(root, ['ls-files']).split('\n')
  assert.ok(committed.includes('instance.json'))
  assert.equal(committed.includes('.env'), false, 'the secret stays out of git')
  assert.match(git(root, ['log', '--format=%s']), /^Create from __master @ [0-9a-f]{7}/)
  assert.equal(listInstances(workspace.projectsDir)[0].name, 'demo')
  assert.equal(projectRootFor(path.join(root, 'data', 'ships'), 'fallback'), root)
})

test('new: refuses a taken name, a bad name and uncommitted template changes', async () => {
  const workspace = tempWorkspace()
  await create(workspace)
  await assert.rejects(create(workspace), /exists already/)
  await assert.rejects(create(workspace, { name: 'Demo 2' }), /invalid instance name/)

  fs.appendFileSync(path.join(workspace.masterRoot, 'src', 'payload.config.ts'), '// edit\n')
  await assert.rejects(create(workspace, { name: 'other' }), /commit these master files first.*src\/payload\.config\.ts/)
  fs.appendFileSync(path.join(workspace.masterRoot, 'data', 'ships', 'sample-01.json'), ' ')
  git(workspace.masterRoot, ['checkout', '--', 'src/payload.config.ts'])
  const created = await create(workspace, { name: 'other' })
  assert.equal(created.appPort, 3102, 'a changed demo file does not block, and ports move on')
})
