// Runs docker compose in a project folder (master or an instance). Its output goes to stderr (the log),
// so stdout stays free for the CLI's JSON result; stdout is also captured for the caller.

import { spawn } from 'node:child_process'

/**
 * @param {string[]} args compose arguments, e.g. ['up', '-d']
 * @param {string} root project folder with the docker-compose.yml
 * @returns {Promise<{ code: number, stdout: string }>}
 */
export function compose(args, root) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['compose', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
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

/** A command in the project's running "payload" service, e.g. ['pnpm', 'payload', 'migrate']. */
export function composeExec(args, root) {
  return compose(['exec', '-T', 'payload', ...args], root)
}
