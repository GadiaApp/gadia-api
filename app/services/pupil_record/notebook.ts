import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { EntryKind, Publication } from '#contracts/pupil_record'
import type { Grant } from '#contracts/rights'
import { AlreadyShown, EntryNotFound } from '#exceptions/record_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import NotebookEntry from '#models/notebook_entry'
import RecordSignature from '#models/record_signature'
import { openPupils, refuseOwnFamily } from '#services/pupil_record/access'
import { isShown, momentOf } from '#services/pupil_record/publication'
import { lastDayOfEntry } from '#services/pupil_record/retention'
import type { Rights } from '#services/rights_service'

export interface EntryText {
  kind: EntryKind
  text: string
  needsSignature: boolean
}

/**
 * Words to the families. The author corrects them until they are read, the school life at any
 * time.
 */
export default class Notebook {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Writes the same word to several pupils, all of them or none
   */
  async write(pupilIds: string[], said: EntryText, publication: Publication = 'usual') {
    const grants = await openPupils('record.write', pupilIds, this.rights, this.trx)
    if (publication !== 'usual')
      grants.push(...(await openPupils('record.handle', pupilIds, this.rights, this.trx)))
    const writtenOn = this.rights.day
    const shownFrom = await momentOf(publication, this.trx)
    const shared = {
      ...{ ...said, writtenOn, shownFrom, version: 1 },
      authorId: this.rights.personId,
      erasedOn: lastDayOfEntry(writtenOn, shownFrom),
    }
    await NotebookEntry.createMany(
      pupilIds.map((pupilId) => ({ ...shared, pupilId })),
      { client: this.trx }
    )
    return { grants }
  }

  async change(id: string, version: number, said: EntryText) {
    const { row, grants } = await this.open(id, version)
    row.merge(said)
    const isNew = Object.keys(row.$dirty).length > 0
    await row.merge({ version: version + 1 }).save()
    if (isNew && isShown(row)) {
      await RecordSignature.query({ client: this.trx }).where('entryId', id).delete()
      await row.merge({ warnedAt: null }).save()
    }
    return { id, pupilId: row.pupilId, grants }
  }

  async remove(id: string, version: number) {
    const { row, grants } = await this.open(id, version)
    await row.delete()
    return { id, pupilId: row.pupilId, grants }
  }

  async publish(id: string, version: number, publication: Publication) {
    const { row, grants, isHandled } = await this.open(id, version)
    if (!isHandled) throw new EntryNotFound()
    if (isShown(row)) throw new AlreadyShown()
    const shownFrom = await momentOf(publication, this.trx)
    const erasedOn = lastDayOfEntry(row.writtenOn, shownFrom)
    await row.merge({ shownFrom, erasedOn, version: version + 1 }).save()
    return { id, pupilId: row.pupilId, grants }
  }

  private async open(id: string, version: number) {
    const row = await NotebookEntry.query({ client: this.trx }).where({ id }).forUpdate().first()
    if (!row) throw new EntryNotFound()
    const handling = await this.rights.explain('record.handle', row.pupilId, this.trx)
    if (handling) await refuseOwnFamily([row.pupilId], this.rights, this.trx)
    const isAuthor = row.authorId === this.rights.personId
    const grant: Grant | null =
      handling ??
      (isAuthor ? await this.rights.explain('record.write', row.pupilId, this.trx) : null)
    if (!grant) throw new EntryNotFound()
    if (row.version !== version) throw new ChangedMeanwhile()
    if (!handling && isShown(row)) throw new AlreadyShown()
    return { row, grants: [grant], isHandled: handling !== null }
  }
}
