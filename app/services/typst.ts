import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { Readable } from 'node:stream'
import env from '#start/env'

const LONGEST_MS = 30_000
const MOST_ERROR_CHARACTERS = 500
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

export interface Logo {
  type: string
  content: Readable
}

/**
 * What Typst says, without what it quotes: the journal of the server names no pupil
 */
const describeProblem = (text: string) =>
  text
    .split('\n')
    .filter((line) => line.startsWith('error'))
    .join(' ')
    .replace(/[`"][^`]*[`"]/g, '…')
    .slice(0, MOST_ERROR_CHARACTERS)

/**
 * Typst only knows its own folder and its path: neither the secrets of the server nor its files
 */
async function run(folder: string, options: string[]) {
  const child = spawn(env.get('TYPST_PATH') || 'typst', options, {
    cwd: folder,
    env: { PATH: process.env.PATH, HOME: folder },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: LONGEST_MS,
    killSignal: 'SIGKILL',
  })
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  const [code, output, problem] = await Promise.all([
    ended,
    buffer(child.stdout),
    buffer(child.stderr),
  ])
  return { isDone: code === 0, output, problem: describeProblem(problem.toString()) }
}

const inFolder = (folder: string) => ['--root', folder, '--ignore-system-fonts']

/**
 * Gives a folder to one document, and removes it with all that it holds.
 */
export async function withTypstFolder<Result>(make: (folder: string) => Promise<Result>) {
  const folder = await mkdtemp(join(tmpdir(), 'gadia-typst-'))
  try {
    return await make(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/**
 * The file that can be archived and read aloud, or an ordinary one. The first one refuses a sign
 * that its font does not have: one name or one emoji would stop the whole document.
 */
export async function compileTypst(folder: string, source: string, output: string) {
  const compile = (options: string[]) =>
    run(folder, ['compile', ...inFolder(folder), ...options, source, output])
  const best = await compile(['--pdf-standard', 'a-2a,ua-1'])
  if (best.isDone) return
  const ordinary = await compile([])
  if (!ordinary.isDone) throw new Error(`Typst has failed: ${ordinary.problem}`)
}

/**
 * Asks Typst something about a document that it can compile, for example where a part is drawn.
 */
export async function askTypst<Answer>(
  folder: string,
  source: string,
  question: string
): Promise<Answer> {
  const { isDone, output, problem } = await run(folder, [
    ...['eval', ...inFolder(folder)],
    ...['--in', source, question],
  ])
  if (!isDone) throw new Error(`Typst has failed: ${problem}`)
  return JSON.parse(output.toString())
}

/**
 * Puts the logo of the school beside the document, and gives the name of its file.
 */
export async function writeLogo(folder: string, logo: Logo | null): Promise<string | null> {
  if (!logo) return null
  const name = `logo.${EXTENSIONS[logo.type]}`
  await writeFile(join(folder, name), await buffer(logo.content))
  return name
}
