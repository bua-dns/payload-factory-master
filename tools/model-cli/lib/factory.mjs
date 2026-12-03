// "new": creates a project instance under projects/<name> from master's last commit, and starts it.

import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

import { compose, composeExec } from './docker.mjs'
import { renderIndex } from './generate.mjs'
import { relative, SLUG_PATTERN, writeJson, writeText } from './model-files.mjs'
import { INSTANCE_FILE, listInstances } from './projects.mjs'
import {
  BASE_MIGRATION,
  isTemplateFile,
  personalizeCompose,
  personalizePackage,
  renderEnv,
  renderGitignoreTail,
  renderMigrationsIndex,
  renderReadme,
} from './template.mjs'

const MASTER_PORTS = { app: 3100, db: 5433 }

export function runGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

const nulList = (text) => text.split('\0').filter(Boolean)

/** Master's committed files that go into an instance. Refuses while any of them has uncommitted changes. */
export function templateFiles(masterRoot, git = runGit) {
  const changed = nulList(git(masterRoot, ['status', '--porcelain', '-z', '--untracked-files=no']))
    .map((entry) => entry.slice(3))
    .filter(isTemplateFile)
  if (changed.length) throw new Error(`commit these master files first (an instance is made from master's last commit): ${changed.join(', ')}`)
  return nulList(git(masterRoot, ['ls-files', '-z'])).filter(isTemplateFile)
}

export function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => server.close(() => resolve(true)))
    server.listen(port, '0.0.0.0')
  })
}

function envPort(envFile, key) {
  if (!fs.existsSync(envFile)) return null
  const match = fs.readFileSync(envFile, 'utf8').match(new RegExp(`^${key}=(\\d+)`, 'm'))
  return match ? Number(match[1]) : null
}

/** Ports of master and every instance; the next pair is one above the highest, skipping ports in use on the host. */
export async function choosePorts({ masterRoot, instances, isFree }) {
  const masterEnv = path.join(masterRoot, '.env')
  const used = [
    { app: envPort(masterEnv, 'APP_PORT') ?? MASTER_PORTS.app, db: envPort(masterEnv, 'DB_PORT') ?? MASTER_PORTS.db },
    ...instances.map((instance) => ({ app: instance.appPort, db: instance.dbPort })),
  ]
  const next = async (key) => {
    let port = Math.max(...used.map((ports) => ports[key])) + 1
    while (!(await isFree(port))) port += 1
    return port
  }
  return { app: await next('app'), db: await next('db') }
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

/**
 * Where a --data path goes in the instance: a path under master's data/ keeps its place there;
 * any other folder becomes data/<folder name>/, any other file data/<file name>.
 */
export function dataTarget(masterRoot, source) {
  const fromMasterData = path.relative(path.join(masterRoot, 'data'), source)
  const insideMasterData = fromMasterData && !fromMasterData.startsWith('..') && !path.isAbsolute(fromMasterData)
  return insideMasterData ? fromMasterData : path.basename(source)
}

function copyData(masterRoot, root, sources) {
  return sources.map((given) => {
    const source = path.resolve(given)
    if (!fs.existsSync(source)) throw new Error(`--data: no such file or folder: ${given}`)
    const target = path.join(root, 'data', dataTarget(masterRoot, source))
    fs.cpSync(source, target, { recursive: true })
    return relative(root, target)
  })
}

function checkName(name, projectsDir) {
  if (!SLUG_PATTERN.test(name ?? '')) throw new Error(`invalid instance name "${name}" (lowercase letters, digits, "-"; starts with a letter)`)
  if (fs.existsSync(path.join(projectsDir, name))) throw new Error(`${path.join(projectsDir, name)} exists already`)
}

/** Writes the instance's own files over the copied template. */
function personalize({ masterRoot, root, instance }) {
  const cliPath = relative(root, path.join(masterRoot, 'tools', 'model-cli'))
  const cliCommand = `node ${cliPath}/cli.mjs`
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
  const write = (file, text) => writeText(path.join(root, file), text)

  write('docker-compose.yml', personalizeCompose(read('docker-compose.yml'), instance.name))
  write('package.json', personalizePackage(read('package.json'), instance.name, cliCommand))
  write('.gitignore', read('.gitignore') + renderGitignoreTail())
  write('README.md', renderReadme(instance, cliCommand))
  write('src/collections/generated/index.ts', renderIndex([]))
  write('src/migrations/index.ts', renderMigrationsIndex([BASE_MIGRATION]))
  write('data/.gitkeep', '')
  write('models/.gitkeep', '')
  write(
    '.env',
    renderEnv(read('.env.example'), {
      PAYLOAD_SECRET: crypto.randomBytes(32).toString('hex'),
      APP_PORT: instance.appPort,
      DB_PORT: instance.dbPort,
      MODEL_CLI_DIR: cliPath,
    }),
  )
  writeJson(path.join(root, INSTANCE_FILE), instance)
}

/**
 * @param {{ name: string, data?: string[], masterRoot: string, projectsDir: string,
 *           git?: Function, isFree?: (port: number) => Promise<boolean>, now?: () => Date }} options
 */
export async function createInstance({ name, data = [], masterRoot, projectsDir, git = runGit, isFree = isPortFree, now = () => new Date() }) {
  checkName(name, projectsDir)
  const files = templateFiles(masterRoot, git)
  const masterSha = git(masterRoot, ['rev-parse', 'HEAD']).trim()
  const ports = await choosePorts({ masterRoot, instances: listInstances(projectsDir), isFree })
  const root = path.join(projectsDir, name)
  const instance = { name, appPort: ports.app, dbPort: ports.db, masterSha, created: now().toISOString() }

  files.forEach((file) => copyFile(path.join(masterRoot, file), path.join(root, file)))
  personalize({ masterRoot, root, instance })
  const copied = copyData(masterRoot, root, data)

  git(root, ['init', '-q', '-b', 'main'])
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', `Create from __master @ ${masterSha.slice(0, 7)}`])
  return { ...instance, root, files: files.length, data: copied, admin: `http://localhost:${instance.appPort}/admin` }
}

/** Polls until the dev server answers (the first start runs pnpm install, which takes minutes). */
export async function waitForServer(url, { timeoutMs = 20 * 60_000, intervalMs = 5000, log = () => {} } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const status = await fetch(url, { redirect: 'manual' }).then((response) => response.status, () => null)
    if (status !== null && status < 500) return status
    log(`waiting for ${url} …`)
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`${url} did not answer within ${Math.round(timeoutMs / 60_000)} minutes (see "docker compose logs payload")`)
}

/** Starts the stack, waits for it, regenerates types and import map without master's demo, commits them. */
export async function startInstance(instance, { git = runGit, log = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const { root, admin } = instance
  const up = await compose(['up', '-d'], root)
  if (up.code !== 0) throw new Error('"docker compose up -d" failed (is Docker running?)')
  await waitForServer(admin, { log })
  for (const script of ['generate:types', 'generate:importmap']) {
    const { code } = await composeExec(['pnpm', script], root)
    if (code !== 0) throw new Error(`"pnpm ${script}" failed in the payload container`)
  }
  if (git(root, ['status', '--porcelain']).trim()) {
    git(root, ['add', '-A'])
    git(root, ['commit', '-q', '-m', 'Regenerate types and import map for this instance'])
  }
  return { started: true }
}
