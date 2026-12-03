// Which project the CLI works on: __master itself, or a project instance under ../projects (made by "new").

import fs from 'node:fs'
import path from 'node:path'

import { PROJECT_ROOT } from './model-files.mjs'

/** The checkout this CLI lives in. On the host that is __master; inside a container it is /home/node/app. */
export const MASTER_ROOT = PROJECT_ROOT
export const PROJECTS_DIR = path.resolve(MASTER_ROOT, '..', 'projects')
export const INSTANCE_FILE = 'instance.json'

function readInstance(dir) {
  const file = path.join(dir, INSTANCE_FILE)
  if (!fs.existsSync(file)) return null
  return { ...JSON.parse(fs.readFileSync(file, 'utf8')), root: dir }
}

/** Every instance in projectsDir (folders with an instance.json), newest first. */
export function listInstances(projectsDir) {
  if (!fs.existsSync(projectsDir)) return []
  return fs
    .readdirSync(projectsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readInstance(path.join(projectsDir, entry.name)))
    .filter(Boolean)
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))
}

export function instanceRoot(projectsDir, name) {
  const root = path.join(projectsDir, name)
  if (!readInstance(root)) throw new Error(`no project instance "${name}" in ${projectsDir} (see "list")`)
  return root
}

/** The project a directory belongs to: the nearest folder upwards with src/payload.config.ts, else the fallback. */
export function projectRootFor(dir, fallback) {
  let current = path.resolve(dir)
  for (;;) {
    if (fs.existsSync(path.join(current, 'src', 'payload.config.ts'))) return current
    const parent = path.dirname(current)
    if (parent === current) return fallback
    current = parent
  }
}
