import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  FileOfOtherSchool,
  FileOfOtherYear,
  OtherSource,
  TooManyFiles,
} from '#exceptions/import_exceptions'
import ImportFile from '#models/import_file'
import SchoolSettings from '#models/school_settings'
import SchoolYear from '#models/school_year'
import ImportDrafts from '#services/import/import_drafts'
import { type OfficialUpload, unzip } from '#services/import/official/archive'
import { OFFICIAL_KINDS, type OfficialKind } from '#services/import/official/closed_list'
import { type OfficialFile, readOfficialFile } from '#services/import/official/official_file'

export interface ReadFile extends OfficialFile {
  name: string
}

/**
 * Reads the files before anything is locked: it can take some seconds.
 */
export async function readOfficialUpload(upload: OfficialUpload): Promise<ReadFile[]> {
  const files = new Map<string, ReadFile>()
  for await (const { name, content } of unzip(upload)) {
    const file = await readOfficialFile(content)
    if (files.has(file.kind)) throw new TooManyFiles()
    files.set(file.kind, { name, ...file })
  }
  return [...files.values()]
}

export const describeOfficialFile = ({ id, name, kind, rowCount }: ImportFile) => ({
  id,
  name,
  kind: kind as OfficialKind,
  rowCount,
})

/**
 * The files that would complete an import. None of them is required.
 */
export const listMissing = (files: ImportFile[]) =>
  OFFICIAL_KINDS.filter((kind) => !files.some((file) => file.kind === kind))

/**
 * Keeps the useful part of the official files. The files themselves, which say
 * much more about people, are never written anywhere.
 */
export default class OfficialDrafts {
  constructor(private client: TransactionClientContract) {}

  /**
   * A second file of the same kind replaces the first one.
   */
  async addFiles(importId: string, uploaderId: string, files: ReadFile[]) {
    const { client } = this
    const drafts = new ImportDrafts(client)
    const draft = await drafts.lock(importId)
    if (draft.source !== 'official') throw new OtherSource()
    await this.checkOrigin(importId, draft.schoolYearId, files)

    await drafts.forgetAnswers(importId)
    const kinds = files.map(({ kind }) => kind)
    await ImportFile.query({ client }).where({ importId }).whereIn('kind', kinds).delete()
    const rows = files.map(({ name, kind, count, schoolCode, root }) => ({
      importId,
      uploaderId,
      name,
      kind,
      schoolCode,
      content: Buffer.from(JSON.stringify(root)),
      rowCount: count,
      headers: [],
      examples: [],
      columns: [],
    }))
    for (const row of rows) await ImportFile.create(row, { client })
  }

  /**
   * One school and one year for all the files, the ones of this school when its
   * code is known.
   */
  private async checkOrigin(importId: string, yearId: string, files: ReadFile[]) {
    const { client } = this
    const settings = await SchoolSettings.query({ client }).first()
    const { startsOn } = await SchoolYear.findOrFail(yearId, { client })
    const kept = await ImportFile.query({ client })
      .where({ importId })
      .whereNotIn(
        'kind',
        files.map(({ kind }) => kind)
      )
      .select('schoolCode')
    const codes = new Set([...kept, ...files].map(({ schoolCode }) => schoolCode))
    if (settings?.officialCode) codes.add(settings.officialCode)
    if (codes.size > 1) throw new FileOfOtherSchool()
    if (files.some(({ year }) => String(year) !== startsOn.slice(0, 4))) throw new FileOfOtherYear()
  }
}
