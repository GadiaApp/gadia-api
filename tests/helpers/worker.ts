import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from '@japa/runner/core'
import app from '@adonisjs/core/services/app'

type Cleanup = TestContext['cleanup']

/**
 * Starts a worker in its own process, as in production
 */
export function startWorker(cleanup: Cleanup, command = 'queue:work') {
  const child = spawn(process.execPath, ['ace.js', command], {
    cwd: app.makePath(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))
  const exited = once(child, 'exit').then(([code]) => code as number | null)

  const stop = async (signal: NodeJS.Signals = 'SIGTERM') => {
    child.kill(signal)
    return exited
  }
  cleanup(async () => {
    await stop('SIGKILL')
  })
  return { stop, exited, output: () => output }
}

/**
 * File in which jobs of other processes leave a trace
 */
export async function createTrace(cleanup: Cleanup) {
  const folder = await mkdtemp(join(tmpdir(), 'gadia-queue-'))
  const file = join(folder, 'trace')
  cleanup(() => rm(folder, { recursive: true }))

  const lines = async (prefix: string) => {
    const content = await readFile(file, 'utf8').catch(() => '')
    return content.split('\n').filter((line) => line.startsWith(prefix))
  }
  const count = async (prefix: string) => {
    const found = await lines(prefix)
    return found.length
  }
  return { file, lines, count }
}

export async function waitFor(condition: () => Promise<boolean>, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Condition not met after ${timeoutMs} ms`)
    await delay(50)
  }
}
