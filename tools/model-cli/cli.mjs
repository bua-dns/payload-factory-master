#!/usr/bin/env node
// Entry point: node tools/model-cli/cli.mjs <command> ... (no command in a terminal opens the menu)
import { confirm, input, select, Separator } from '@inquirer/prompts'

import { main } from './lib/app.mjs'
import { runMenu } from './lib/menu.mjs'
import { PROJECT_ROOT } from './lib/model-files.mjs'

const context = { output: process.stderr }

function openMenu() {
  return runMenu({
    root: PROJECT_ROOT,
    prompts: {
      select: (config) => select(config, context),
      input: (config) => input(config, context),
      confirm: (config) => confirm(config, context),
      Separator,
    },
    run: (argv, emit) => main(argv, { emit }),
    write: (line) => process.stderr.write(`${line}\n`),
  })
}

async function start(argv) {
  const isTerminal = process.stdin.isTTY && process.stderr.isTTY
  if (argv.length === 0 && isTerminal) return openMenu()
  return main(argv, { menu: openMenu })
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
