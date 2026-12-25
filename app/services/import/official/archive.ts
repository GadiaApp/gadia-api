import { once } from 'node:events'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { type Entry, fromBuffer, type Options, type ZipFile } from 'yauzl'
import {
  FileTooLarge,
  FileUnknown,
  FileUnreadable,
  TooManyFiles,
} from '#exceptions/import_exceptions'

const MAX_ENTRIES = 20
export const MAX_XML_BYTES = 60 * 1024 * 1024

export interface OfficialUpload {
  name: string
  content: Uint8Array
}

const openArchive = promisify<Buffer, Options, ZipFile>(fromBuffer)

const isArchive = (content: Uint8Array) =>
  content[0] === 0x50 && content[1] === 0x4b && content[2] === 0x03 && content[3] === 0x04

/**
 * The next entry of an archive, or null after the last one
 */
async function readEntry(archive: ZipFile): Promise<Entry | null> {
  const stop = new AbortController()
  const { signal } = stop
  try {
    const next = Promise.race([
      once(archive, 'entry', { signal }).then(([entry]) => entry as Entry),
      once(archive, 'end', { signal }).then(() => null),
    ])
    archive.readEntry()
    return await next
  } finally {
    stop.abort()
  }
}

/**
 * Counts what is really unpacked: the size that an archive declares can lie.
 */
async function unpack(archive: ZipFile, entry: Entry, maxBytes: number): Promise<Buffer> {
  const open = promisify(archive.openReadStream.bind(archive)) as (
    entry: Entry
  ) => Promise<NodeJS.ReadableStream>
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of await open(entry)) {
    size += chunk.length
    if (size > maxBytes) throw new FileTooLarge()
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function* listFiles(archive: ZipFile): AsyncGenerator<OfficialUpload> {
  let left = MAX_XML_BYTES
  for (let entry = await readEntry(archive); entry; entry = await readEntry(archive)) {
    const name = basename(entry.fileName)
    if (/\.zip$/i.test(name)) throw new FileUnknown()
    if (!/\.xml$/i.test(name) || name.startsWith('.')) continue
    if (entry.uncompressedSize > left) throw new FileTooLarge()
    const content = await unpack(archive, entry, left)
    left -= content.length
    yield { name, content }
  }
}

/**
 * Opens an archive in memory, one file after another. Any other file is given
 * as it is.
 */
export async function* unzip({ name, content }: OfficialUpload): AsyncGenerator<OfficialUpload> {
  if (!isArchive(content)) {
    yield { name, content }
    return
  }
  let archive: ZipFile
  try {
    archive = await openArchive(Buffer.from(content), { lazyEntries: true })
  } catch {
    throw new FileUnreadable()
  }
  if (archive.entryCount > MAX_ENTRIES) throw new TooManyFiles()
  let isEmpty = true
  try {
    for await (const file of listFiles(archive)) {
      isEmpty = false
      yield file
    }
  } catch (error) {
    if (error instanceof Error && 'status' in error) throw error
    throw new FileUnreadable()
  }
  if (isEmpty) throw new FileUnknown()
}
