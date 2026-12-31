import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import AbsenceNotice from '#models/absence_notice'
import AbsenceStatement from '#models/absence_statement'
import Letter from '#models/letter'
import StoredFile from '#models/stored_file'
import AttendancePurgeService from '#services/attendance/attendance_purge_service'
import { openFamily, SECRET } from '#tests/helpers/absent_pupil'
import { MONDAY } from '#tests/helpers/days'
import { onSchoolDay } from '#tests/helpers/school_day'

const LETTER = {} as Letter['content']

const PDF = Buffer.from('%PDF-1.7\nfictional')
const A_YEAR_LATER = DateTime.fromISO(MONDAY, { zone: 'utc' }).plus({ years: 1, hours: 4 })

const purge = async (now: DateTime) => {
  const service = await app.container.make(AttendancePurgeService)
  return service.run(now)
}

test.group('Attendance | what is erased after a year', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keeps everything until the last day', async ({ client, assert }) => {
    const { say, mother, decide, reason } = await openFamily(client)
    await say(mother)
    await decide({ reasonId: reason.id, schoolState: 'accepted' })
    const nothing = { absences: 0, statements: 0, notices: 0, letters: 0, offers: 0 }
    assert.deepEqual(await purge(A_YEAR_LATER), nothing)
  })

  test('erases why, and keeps the roll call and what was decided', async ({ client, assert }) => {
    const { say, mother, ownOf, decide, reason, absence, nina, school } = await openFamily(client)
    await say(mother)
    const { id } = await ownOf(mother)
    await mother.upload('PUT', `/api/family/statements/${id}/file`, 'file', PDF, 'mot.pdf')
    await decide({ reasonId: reason.id, schoolState: 'accepted', comment: SECRET })
    await AbsenceNotice.create({
      ...{ absenceId: absence.id, recipientId: nina.id },
      ...{ senderId: school.person.id, isMailed: false },
    })
    await Letter.create({
      ...{ batchId: absence.id, name: 'Rappel', content: LETTER },
      ...{ pupilId: nina.id, authorId: school.person.id },
    })
    const countMarks = () => db.from('attendances').count('* as total')
    const marks = await countMarks()

    const later = A_YEAR_LATER.plus({ years: 1 })
    const erased = await purge(later)
    assert.deepInclude(erased, { absences: 1, statements: 1 })
    assert.lengthOf(await AbsenceStatement.all(), 0)
    const [file] = await StoredFile.all()
    assert.isNotNull(file.deletedAt)
    await absence.refresh()
    assert.deepInclude(absence.$attributes, {
      ...{ reasonId: null, comment: null, familyMessage: null },
      ...{ schoolState: 'accepted', wasCounted: false },
    })
    assert.deepEqual(await countMarks(), marks)
    assert.deepInclude(await purge(later), { absences: 0, statements: 0 })
  })

  test('still knows that the family had answered', async ({ client, assert }) => {
    const { say, mother, absence } = await openFamily(client)
    await say(mother)
    await purge(A_YEAR_LATER.plus({ days: 1 }))
    await absence.refresh()
    assert.equal(absence.familyState, 'justified')
    assert.lengthOf(await AbsenceStatement.all(), 0)
  })

  test('leaves the notices and letters of this year', async ({ client, assert }) => {
    const { absence, nina, school } = await openFamily(client)
    const letter = await Letter.create({
      ...{ batchId: absence.id, name: 'Rappel', content: LETTER },
      ...{ pupilId: nina.id, authorId: school.person.id },
    })
    const sent = letter.createdAt.startOf('day')
    assert.deepInclude(await purge(sent.plus({ months: 11 })), { letters: 0 })
    assert.deepInclude(await purge(sent.plus({ years: 1, days: 2 })), { letters: 1 })
  })
})
