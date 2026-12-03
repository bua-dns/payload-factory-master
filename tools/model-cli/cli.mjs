#!/usr/bin/env node
// Entry point: node tools/model-cli/cli.mjs <command> ... (no command in a terminal opens the menu)
// Works on the project the current directory belongs to (__master or an instance), or on --project <name>.
import { checkbox, confirm, input, select, Separator } from '@inquirer/prompts'

import { main } from './lib/app.mjs'
import { runMenu } from './lib/menu.mjs'
import { runProjectMenu } from './lib/project-menu.mjs'
import { listInstances, MASTER_ROOT, PROJECTS_DIR, projectRootFor } from './lib/projects.mjs'

const context = { output: process.stderr }
const prompts = {
  select: (config) => select(config, context),
  input: (config) => input(config, context),
  confirm: (config) => confirm(config, context),
  checkbox: (config) => checkbox(config, context),
  Separator,
}
const write = (line) => process.stderr.write(`${line}\n`)

function openProject(root) {
  if (root !== MASTER_ROOT) write(`Project: ${root}`)
  return runMenu({ root, prompts, write, run: (argv, emit) => main(argv, { root, emit }) })
}

/** In master without --project, the menu asks for the project first; in an instance it opens right away. */
function openMenu({ root, chosen }) {
  if (chosen || root !== MASTER_ROOT) return openProject(root)
  return runProjectMenu({
    masterRoot: MASTER_ROOT,
    projectsDir: PROJECTS_DIR,
    listInstances: () => listInstances(PROJECTS_DIR),
    prompts,
    write,
    run: (argv, emit) => main(argv, { emit }),
    openProject,
  })
}

async function start(argv) {
  const root = projectRootFor(process.cwd(), MASTER_ROOT)
  const isTerminal = process.stdin.isTTY && process.stderr.isTTY
  if (argv.length === 0 && isTerminal) return openMenu({ root, chosen: false })
  return main(argv, { root, menu: openMenu })
}

start(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error) => {
    if (error?.name === 'ExitPromptError') {
      process.exitCode = 130
      return
    }
    process.stderr.write(`Error: ${error.message}\n`)
    process.exitCode = 1
  },
)
