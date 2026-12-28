import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import type { Readable } from 'node:stream'
import app from '@adonisjs/core/services/app'
import env from '#start/env'
import type { LetterContent } from '#contracts/letters'

const LONGEST_MS = 30_000
const MOST_ERROR_CHARACTERS = 500
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

interface Logo {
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
  const child = spawn(
    env.get('TYPST_PATH') || 'typst',
    [
      ...['compile', '--root', folder, '--ignore-system-fonts'],
      ...options,
      ...['letter.typ', 'letters.pdf'],
    ],
    {
      cwd: folder,
      env: { PATH: process.env.PATH, HOME: folder },
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: LONGEST_MS,
      killSignal: 'SIGKILL',
    }
  )
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  const [code, problem] = await Promise.all([ended, buffer(child.stderr)])
  return { isDone: code === 0, problem: describeProblem(problem.toString()) }
}

/**
 * The file that can be archived and read aloud, or an ordinary one. The first one refuses a sign
 * that its font does not have: one name or one emoji would stop all the letters.
 */
async function compile(folder: string) {
  const best = await run(folder, ['--pdf-standard', 'a-2a,ua-1'])
  if (best.isDone) return
  const ordinary = await run(folder, [])
  if (!ordinary.isDone) throw new Error(`Typst has failed: ${ordinary.problem}`)
}

/**
 * Makes one PDF with all these letters. What they say goes through a file of data: Typst never
 * reads it as a part of its program.
 */
export async function printLetters(letters: LetterContent[], logo: Logo | null): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'gadia-letters-'))
  try {
    const picture = logo ? `logo.${EXTENSIONS[logo.type]}` : null
    if (logo && picture) await writeFile(join(folder, picture), await buffer(logo.content))
    const data = {
      title: letters.length === 1 ? letters[0].subject : 'Courriers',
      author: letters[0].school || 'Gadia',
      logo: picture,
      letters,
    }
    await writeFile(join(folder, 'letters.json'), JSON.stringify(data))
    await copyFile(app.makePath('resources/letters/letter.typ'), join(folder, 'letter.typ'))
    await compile(folder)
    return await readFile(join(folder, 'letters.pdf'))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
