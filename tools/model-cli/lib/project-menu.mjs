// First menu screen in __master: which project to model (master or an instance), or create a new instance.
// All I/O is injected, like in menu.mjs.

import fs from 'node:fs'
import path from 'node:path'

import { SLUG_PATTERN } from './model-files.mjs'

export function projectChoices({ masterRoot, instances }, Separator) {
  return [
    { name: '__master (factory, ships demo)', value: masterRoot },
    ...instances.map((instance) => ({ name: `${instance.name} · ${instance.admin ?? `http://localhost:${instance.appPort}/admin`}`, value: instance.root })),
    new Separator(),
    { name: 'New project instance →', value: 'new' },
    { name: 'Quit', value: 'quit' },
  ]
}

/** Master's sample data offered for a new instance: the folders and files directly in data/. */
export function sampleChoices(masterRoot) {
  const dataRoot = path.join(masterRoot, 'data')
  if (!fs.existsSync(dataRoot)) return []
  return fs
    .readdirSync(dataRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() || entry.name.endsWith('.json'))
    .map((entry) => ({ name: `data/${entry.name}${entry.isDirectory() ? '/' : ''}`, value: path.join(dataRoot, entry.name) }))
}

function validateName(projectsDir) {
  return (value) => {
    if (!SLUG_PATTERN.test(value)) return 'lowercase letters, digits and "-", starting with a letter (e.g. "museum-x")'
    return !fs.existsSync(path.join(projectsDir, value)) || `${value} exists already in ${projectsDir}`
  }
}

/**
 * @param {{ masterRoot: string, projectsDir: string, listInstances: () => object[],
 *           prompts: { select, input, confirm, checkbox, Separator }, run: (argv, emit) => Promise<number>,
 *           write: (line: string) => void, openProject: (root: string) => Promise<number> }} deps
 * @returns {Promise<number>} exit code
 */
export async function runProjectMenu({ masterRoot, projectsDir, listInstances, prompts, run, write, openProject }) {
  async function createDialog() {
    const name = await prompts.input({ message: 'Name of the new instance (folder in projects/)', validate: validateName(projectsDir) })
    const samples = sampleChoices(masterRoot)
    const data = samples.length ? await prompts.checkbox({ message: 'Copy sample data from master (space toggles)', choices: samples }) : []
    const up = await prompts.confirm({ message: 'Start it now? (docker; the first start takes several minutes)', default: true })
    const argv = ['new', name, ...data.flatMap((file) => ['--data', file]), ...(up ? [] : ['--no-up'])]
    write(`Running: model-cli ${argv.join(' ')}`)
    let created = null
    try {
      await run(argv, (result) => (created = result))
    } catch (error) {
      write(`Error: ${error.message}`)
      return null
    }
    write(`Created ${created.root} (${created.files} files, ports ${created.appPort}/${created.dbPort}). Admin: ${created.admin}`)
    return created.root
  }

  let preselected = masterRoot
  for (;;) {
    const choices = projectChoices({ masterRoot, instances: listInstances() }, prompts.Separator)
    const choice = await prompts.select({ message: 'Project', choices, default: preselected, pageSize: 14 })
    if (choice === 'quit') return 0
    if (choice !== 'new') return openProject(choice)
    preselected = (await createDialog()) ?? preselected
  }
}
