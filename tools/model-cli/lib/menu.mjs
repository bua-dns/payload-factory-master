// Interactive menu over the model-cli commands. Every step runs a CLI command through `run`;
// all I/O (prompts, output, commands, file probe) is injected so sessions can be scripted in tests.

import path from 'node:path'

import { fsProbe, listDataFiles, modelPaths, SLUG_PATTERN, slugFor } from './model-files.mjs'
import { STATES, targetStatus } from './status.mjs'

const ICONS = { [STATES.done]: '✓', [STATES.todo]: '•', [STATES.changed]: '↻', [STATES.blocked]: '–' }

const STEP_TITLES = {
  infer: (slug) => `Infer a draft model for "${slug}" from this file (free, local)`,
  accept: () => 'Accept draft as the reviewed model (copies it once)',
  generate: () => 'Generate Payload collection files (free, local)',
  migrate: () => 'Migrate the database (docker, writes to the DB)',
  import: (slug) => `Import this file's records into "${slug}" (docker, writes to the DB)`,
}

export function statusLine(status) {
  const key = status.importKey ? `import key ${status.importKey}` : 'no import key yet'
  const imported = status.lastImport ? `last import ${status.lastImport.slice(0, 16).replace('T', ' ')}` : 'not imported yet'
  return `${status.file} → ${status.slug} · ${key} · ${imported}`
}

function stepChoice(step, slug) {
  const name = `${ICONS[step.state]} ${step.number} ${STEP_TITLES[step.id](slug)}`
  if (step.state === STATES.blocked) return { name, value: step.id, disabled: `(${step.detail})` }
  if (step.id === 'accept' && step.state === STATES.changed) {
    return { name, value: step.id, disabled: '(draft changed: compare and merge by hand)' }
  }
  return { name, value: step.id, description: step.detail }
}

export function mainChoices(status, fileCount, Separator) {
  const steps = status.steps.map((step) => stepChoice(step, status.slug))
  const accepted = status.steps.find((step) => step.id === 'accept').state
  const canCompare = accepted === STATES.done || accepted === STATES.changed
  return [
    ...steps,
    new Separator(),
    ...(canCompare ? [{ name: 'Compare draft with the reviewed model', value: 'compare' }] : []),
    ...(fileCount > 1 ? [{ name: 'Choose another data file →', value: 'file' }] : []),
    { name: `Change the collection (now "${status.slug}") →`, value: 'slug' },
    new Separator(),
    { name: 'Refresh status', value: 'refresh' },
    { name: 'Quit', value: 'quit' },
  ]
}

const SUMMARIES = {
  infer: (r) => `${r.draft}: ${r.fields} top-level fields from ${r.records} record(s), import key ${r.importKey ?? '(none found)'}`,
  accept: (r) => `${r.model} written. Review and edit it, then generate.`,
  compare: (r) => compareSummary(r),
  generate: (r) => `wrote ${r.written.join(', ')}`,
  migrate: (r) => (r.created.length ? `created ${r.created.join(', ')}` : 'no schema changes, nothing created'),
  import: (r) => importSummary(r),
}

function compareSummary(result) {
  const lines = [
    ...result.onlyInDraft.map((field) => `  + only in draft: ${field}`),
    ...result.onlyInModel.map((field) => `  - only in model: ${field}`),
    ...result.typeChanged.map((line) => `  ~ ${line}`),
  ]
  return lines.length ? `differences:\n${lines.join('\n')}` : 'draft and model have the same fields'
}

export function importSummary(result) {
  const head = `${result.create} to create · ${result.update} to update · ${result.unchanged} unchanged · ${result.errors.length} errors`
  const errors = result.errors.map((error) => `  error ${error.where}: ${error.message}`)
  const issues = result.issues.map((issue) => `  note (${issue.count}×): ${issue.message}`)
  return [head, ...errors, ...issues].join('\n')
}

function fileChoices(files) {
  return files.map(({ file }, index) => ({ name: index === 0 ? `${file} (newest)` : file, value: file }))
}

function validateSlug(value) {
  return SLUG_PATTERN.test(value) || 'lowercase letters, digits and "-", starting with a letter (e.g. "ships")'
}

function createSession({ root, prompts, run, write, probe }) {
  async function runCommand(argv) {
    write(`Running: model-cli ${argv.join(' ')}`)
    const started = Date.now()
    let result = null
    try {
      await run(argv, (value) => {
        result = value
      })
    } catch (error) {
      write(`Error: ${error.message}`)
      return null
    }
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    write(`Done in ${seconds}s. ${SUMMARIES[argv[0]](result)}`)
    return result
  }

  async function confirmThen(message, argv, defaultAnswer) {
    if (await prompts.confirm({ message, default: defaultAnswer })) return runCommand(argv)
    write('Skipped.')
    return null
  }

  async function importStep({ file, slug }) {
    const argv = ['import', file, '--slug', slug]
    const plan = await runCommand([...argv, '--dry-run'])
    if (!plan) return
    const writes = plan.create + plan.update
    if (writes === 0) {
      write(`Nothing to write (${plan.unchanged} unchanged).`)
      return
    }
    const message = `Write ${writes} records from ${file} to "${slug}" (${plan.create} to create, ${plan.update} to update)?`
    await confirmThen(message, argv, false)
  }

  const STEP_RUNNERS = {
    infer: ({ file, slug }) => runCommand(['infer', file, '--slug', slug]),
    accept: ({ slug }) => confirmThen(`Copy models/${slug}.draft.json to models/${slug}.model.json?`, ['accept', slug], true),
    compare: ({ slug }) => runCommand(['compare', slug]),
    generate: () => runCommand(['generate']),
    migrate: () => confirmThen('Create and apply a migration on the test database?', ['migrate'], false),
    import: (target) => importStep(target),
  }

  async function chooseFile(files, current) {
    if (files.length === 1) return files[0].file
    return prompts.select({ message: 'Data file', choices: fileChoices(files), default: current ?? files[0].file, pageSize: 12 })
  }

  async function askSlug(file, current) {
    return prompts.input({ message: `Collection for ${file}`, default: current ?? slugFor(file), validate: validateSlug })
  }

  /** The suggested collection is taken without asking when its reviewed model already exists. */
  async function chooseTarget(files, currentFile) {
    const file = await chooseFile(files, currentFile)
    const suggested = slugFor(file)
    const known = probe.mtime(path.resolve(modelPaths(root, suggested).model)) !== null
    return { file, slug: known ? suggested : await askSlug(file) }
  }

  async function loop(files, Separator) {
    let target = await chooseTarget(files)
    for (;;) {
      const status = targetStatus(root, target, probe)
      write(statusLine(status))
      const choice = await prompts.select({
        message: 'Next step',
        choices: mainChoices(status, files.length, Separator),
        default: status.next ?? 'quit',
        pageSize: 14, // whole menu visible, no scrolling
      })
      if (choice === 'quit') return 0
      if (choice === 'file') target = await chooseTarget(files, target.file)
      if (choice === 'slug') target = { ...target, slug: await askSlug(target.file, target.slug) }
      if (STEP_RUNNERS[choice]) await STEP_RUNNERS[choice](target)
    }
  }

  return { loop }
}

/**
 * @param {{ root: string, prompts: { select, input, confirm, Separator },
 *           run: (argv: string[], emit: Function) => Promise<number>, write: (line: string) => void, probe?: object }} deps
 * @returns {Promise<number>} exit code
 */
export async function runMenu({ root, prompts, run, write, probe = fsProbe }) {
  const files = listDataFiles(root, probe)
  if (files.length === 0) {
    write('No data files: put JSON files somewhere under data/ first.')
    return 1
  }
  const session = createSession({ root, prompts, run, write, probe })
  return session.loop(files, prompts.Separator)
}
