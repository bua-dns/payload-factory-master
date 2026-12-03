import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'

import { runProjectMenu } from '../lib/project-menu.mjs'

class Separator {}

const MASTER = path.resolve('/nonexistent/__master')
const PROJECTS = path.resolve('/nonexistent/projects')
const DEMO = { name: 'demo', root: path.join(PROJECTS, 'demo'), appPort: 3101, dbPort: 5434 }

function session({ answers, instances = [], fail }) {
  const queue = [...answers]
  const asked = []
  const commands = []
  const opened = []
  const lines = []
  const answer = (kind) => async (config) => {
    asked.push({ kind, ...config })
    if (queue.length === 0) throw new Error(`no scripted answer for "${config.message}"`)
    return queue.shift()
  }
  const known = [...instances]
  const run = async (argv, emit) => {
    commands.push(argv.join(' '))
    if (fail) throw new Error(fail)
    const created = { ...DEMO, name: argv[1], root: path.join(PROJECTS, argv[1]), files: 40, admin: 'http://localhost:3101/admin' }
    known.unshift(created)
    emit(created)
    return 0
  }
  const done = runProjectMenu({
    masterRoot: MASTER,
    projectsDir: PROJECTS,
    listInstances: () => known,
    prompts: { select: answer('select'), input: answer('input'), confirm: answer('confirm'), checkbox: answer('checkbox'), Separator },
    run,
    write: (line) => lines.push(line),
    openProject: async (root) => {
      opened.push(root)
      return 0
    },
  })
  return { done, asked, commands, opened, lines }
}

test('master is preselected; instances are listed with their admin URL; choosing one opens it', async () => {
  const s = session({ answers: [DEMO.root], instances: [DEMO] })
  assert.equal(await s.done, 0)
  const [prompt] = s.asked
  assert.equal(prompt.default, MASTER)
  assert.ok(prompt.choices.some((choice) => choice.name === 'demo · http://localhost:3101/admin'))
  assert.deepEqual(s.opened, [DEMO.root])
})

test('new instance: name, start confirmed, then back to the list with the new one preselected', async () => {
  // master's data/ does not exist here, so no sample checkbox is shown
  const s = session({ answers: ['new', 'museum-x', false, 'quit'] })
  assert.equal(await s.done, 0)
  assert.deepEqual(s.commands, ['new museum-x --no-up'])
  assert.equal(s.asked.at(-1).default, path.join(PROJECTS, 'museum-x'))
  assert.match(s.lines.at(-1), /^Created .*museum-x/)
  const nameCheck = s.asked[1].validate
  assert.match(nameCheck('Museum X'), /lowercase/)
  assert.equal(nameCheck('museum-y'), true)
})

test('a failing "new" prints the error and returns to the list', async () => {
  const s = session({ answers: ['new', 'museum-x', true, 'quit'], fail: 'Docker is not running' })
  assert.equal(await s.done, 0)
  assert.deepEqual(s.commands, ['new museum-x'])
  assert.ok(s.lines.includes('Error: Docker is not running'))
})
