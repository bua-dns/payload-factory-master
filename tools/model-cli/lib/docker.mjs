// Runs a command in the running "payload" compose service. Its output goes to stderr (the log),
// so stdout stays free for the CLI's JSON result; stdout is also captured for the caller.

import { spawn } from 'node:child_process'
import { PROJECT_ROOT } from './model-files.mjs'

/**
 * @param {string[]} args command inside the container, e.g. ['pnpm', 'payload', 'migrate']
 * @returns {Promise<{ code: number, stdout: string }>}
 */
export function composeExec(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['compose', 'exec', '-T', 'payload', ...args], {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      process.stderr.write(chunk)
    })
    child.stderr.on('data', (chunk) => process.stderr.write(chunk))
    child.on('error', (error) => reject(new Error(`cannot start docker: ${error.message}`)))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout }))
  })
}
