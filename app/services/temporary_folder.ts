import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PREFIX = 'gadia-pupils-'

/**
 * No work lasts so long: a folder of before was left by a process that was killed
 */
const LOST_AFTER_MS = 60 * 60_000

async function sweep() {
  for (const name of await readdir(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue
    const path = join(tmpdir(), name)
    const found = await stat(path).catch(() => null)
    if (found && Date.now() - found.mtimeMs > LOST_AFTER_MS)
      await rm(path, { recursive: true, force: true })
  }
}

/**
 * Gives a folder for files about pupils, and removes it with all that it holds.
 */
export async function withTemporaryFolder<Result>(
  use: (folder: string) => Promise<Result>
): Promise<Result> {
  await sweep()
  const folder = await mkdtemp(join(tmpdir(), PREFIX))
  try {
    return await use(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
