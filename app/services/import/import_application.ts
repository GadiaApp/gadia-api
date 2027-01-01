import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DoubtsLeft, PreviewChanged } from '#exceptions/import_exceptions'
import ApplyImportJob from '#jobs/apply_import_job'
import Import from '#models/import'
import { lockPreview } from '#services/import/import_decisions'
import ImportPreview, { fingerprintOf } from '#services/import/import_preview'
import { eraseContent } from '#services/import/import_purge_service'
import { writeChoices } from '#services/import/write_choices'
import { WriteContext } from '#services/import/write_context'
import { writeMemory } from '#services/import/write_memory'
import {
  writeDepartures,
  writeEnrolments,
  writeGuardians,
  writeNewPeople,
  writeRecords,
  writeTeachers,
} from '#services/import/write_people'
import {
  writeCourses,
  writeGroups,
  writeHeadTeachers,
  writeRooms,
  writeSubjects,
} from '#services/import/write_structure'
import { writeTimetable } from '#services/import/write_timetable'
import { confirmSchool, rememberSchool } from '#services/import/official/school_code'
import { inTransaction } from '#services/queue_service'

/**
 * Writes an import in the school: everything, or nothing.
 */
export default class ImportApplication {
  constructor(private client: TransactionClientContract) {}

  /**
   * Accepts the preview that somebody has read. The work is done in the
   * background.
   */
  async start(id: string, readerId: string, fingerprint: string, schoolCode?: string) {
    const { client } = this
    const found = await lockPreview(id, readerId, client)
    if (found.fingerprint !== fingerprint) throw new PreviewChanged()
    if (found.openDoubts > 0) throw new DoubtsLeft()
    if (found.source === 'official') await confirmSchool(id, schoolCode, client)
    await found.merge({ state: 'applying', failure: null }).save()
    await ApplyImportJob.dispatch({ importId: id }).with(inTransaction(client))
  }

  /**
   * Compares the files again, with the rights of now. If the result is not what
   * was accepted, the new preview is shown instead. Does nothing when another
   * attempt has already succeeded.
   */
  async run(id: string) {
    const { client } = this
    const found = await this.find(id)
    if (!found?.checkerId) return
    const previews = new ImportPreview(client)
    const { plan, year, rights } = await previews.compute(found, found.checkerId)
    if (fingerprintOf(plan) !== found.fingerprint) {
      await previews.store(found, plan, 'SCHOOL_CHANGED')
      return
    }

    const author = { actorId: rights.personId, source: null }
    const context = new WriteContext(plan, year, rights, author, client)
    await writeSubjects(context)
    await writeGroups(context)
    await writeNewPeople(context)
    await writeRecords(context)
    await writeEnrolments(context)
    await writeChoices(context)
    await writeDepartures(context)
    await writeGuardians(context)
    await writeTeachers(context)
    await writeCourses(context)
    await writeHeadTeachers(context)
    await writeRooms(context)
    const timetableId = await writeTimetable(context)
    await writeMemory(context, found.source)
    if (found.source === 'official') await rememberSchool(id, client)
    await eraseContent([id], client)
    await found.merge({ state: 'applied', appliedAt: DateTime.now(), timetableId }).save()
  }

  /**
   * Shows the preview again: nothing was written.
   */
  async giveUp(id: string) {
    const found = await this.find(id)
    await found?.merge({ state: 'ready', failure: 'APPLY_FAILED' }).save()
  }

  private find(id: string) {
    return Import.query({ client: this.client })
      .where({ id, state: 'applying' })
      .forUpdate()
      .first()
  }
}
