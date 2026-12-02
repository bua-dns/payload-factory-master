// Interactive menu over the model-cli commands. Every step runs a CLI command through `run`;
// all I/O (prompts, output, commands, file probe) is injected so sessions can be scripted in tests.

import { fsProbe, listDatasets } from './model-files.mjs'
import { datasetStatus, STATES } from './status.mjs'

const ICONS = { [STATES.done]: '✓', [STATES.todo]: '•', [STATES.changed]: '↻', [STATES.blocked]: '–' }

const STEP_TITLES = {
  infer: (slug) => `Infer draft model from data/${slug} (free, local)`,
  accept: () => 'Accept draft as the reviewed model (copies it once)',
  generate: () => 'Generate Payload collection files (free, local)',
  migrate: () => 'Migrate the database (docker, writes to the DB)',
  import: () => 'Import records into Payload (docker, writes to the DB)',
}

export function statusLine(status) {
  const counts = `${status.files} data file${status.files === 1 ? '' : 's'}`
  const key = status.importKey ? `import key ${status.importKey}` : 'no import key yet'
  const imported = status.lastImport ? `last import ${status.lastImport.slice(0, 16).replace('T', ' ')}` : 'not imported yet'
  return `${status.slug}: ${counts} · ${key} · ${imported}`
}

function stepChoice(step, slug) {
  const name = `${ICONS[step.state]} ${step.number} ${STEP_TITLES[step.id](slug)}`
  if (step.state === STATES.blocked) return { name, value: step.id, disabled: `(${step.detail})` }
  if (step.id === 'accept' && step.state === STATES.changed) {
    return { name, value: step.id, disabled: '(draft changed: compare and merge by hand)' }
  }
  return { name, value: step.id, description: step.detail }
}

export function mainChoices(status, datasetCount, Separator) {
  const steps = status.steps.map((step) => stepChoice(step, status.slug))
  const accepted = status.steps.find((step) => step.id === 'accept').state
  const canCompare = accepted === STATES.done || accepted === STATES.changed
  const extras = [
    ...(canCompare ? [{ name: 'Compare draft with the reviewed model', value: 'compare' }] : []),
    ...(datasetCount > 1 ? [{ name: 'Switch dataset →', value: 'switch' }] : []),
  ]
  return [
    ...steps,
    new Separator(),
    ...extras,
    ...(extras.length ? [new Separator()] : []),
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
    ...result.onlyInDraft.map((path) => `  + only in draft: ${path}`),
    ...result.onlyInModel.map((path) => `  - only in model: ${path}`),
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

  async function importStep(slug) {
    const plan = await runCommand(['import', slug, '--dry-run'])
    if (!plan) return
    const writes = plan.create + plan.update
    if (writes === 0) {
      write(`Nothing to write (${plan.unchanged} unchanged).`)
      return
    }
    const message = `Write ${writes} ${slug} to Payload (${plan.create} to create, ${plan.update} to update)?`
    await confirmThen(message, ['import', slug], false)
  }

  const STEP_RUNNERS = {
    infer: (slug) => runCommand(['infer', slug]),
    accept: (slug) => confirmThen(`Copy models/${slug}.draft.json to models/${slug}.model.json?`, ['accept', slug], true),
    compare: (slug) => runCommand(['compare', slug]),
    generate: () => runCommand(['generate']),
    migrate: () => confirmThen('Create and apply a migration on the test database?', ['migrate'], false),
    import: (slug) => importStep(slug),
  }

  async function pickDataset(datasets, current) {
    return prompts.select({
      message: 'Dataset',
      choices: [...datasets.map((slug) => ({ name: slug, value: slug })), { name: 'Back', value: current }],
      default: current,
    })
  }

  async function loop(datasets, Separator) {
    let slug = datasets[0]
    for (;;) {
      const status = datasetStatus(root, slug, probe)
      write(statusLine(status))
      const choice = await prompts.select({
        message: `Next step for ${slug}`,
        choices: mainChoices(status, datasets.length, Separator),
        default: status.next ?? 'quit',
        pageSize: 12, // whole menu visible, no scrolling

      })
      if (choice === 'quit') return 0
      if (choice === 'switch') slug = await pickDataset(datasets, slug)
      if (STEP_RUNNERS[choice]) await STEP_RUNNERS[choice](slug)
    }
  }

  return { loop }
}

/**
 * @param {{ root: string, prompts: { select, confirm, Separator }, run: (argv: string[], emit: Function) => Promise<number>,
 *           write: (line: string) => void, probe?: object }} deps
 * @returns {Promise<number>} exit code
 */
export async function runMenu({ root, prompts, run, write, probe = fsProbe }) {
  const datasets = listDatasets(root, probe)
  if (datasets.length === 0) {
    write('No datasets: put sample JSON files into data/<slug>/ first.')
    return 1
  }
  const session = createSession({ root, prompts, run, write, probe })
  return session.loop(datasets, prompts.Separator)
}
