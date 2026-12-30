import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import RollCall from '#models/roll_call'
import { createTeaching, findCourse } from '#tests/helpers/courses'
import { createPerson } from '#tests/helpers/people'
import { dataOf } from '#tests/helpers/requests'
import { at, entry, finish, sending } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'
import { createDraft, HOUR, publishDraft } from '#tests/helpers/timetables'
import { signInStaff } from '#tests/helpers/family'

const CLASSES = 20
const PUPILS = 30
const AWAY = 2
const STARTS_ON = '2026-09-01'

/**
 * A minute is what the school has; a computer busy with other tests needs some room
 */
const LONGEST_MS = 20_000

/**
 * A class of thirty pupils, with a teacher who has it on Mondays at eight
 */
async function addClass(schoolYearId: string, rank: number) {
  const group = await Group.create({ schoolYearId, kind: 'class', name: `Classe ${rank}` })
  const pupils = await Person.createMany(
    Array.from({ length: PUPILS }, (_, index) => ({
      firstName: `Élève ${index}`,
      lastName: `Classe ${rank}`,
    }))
  )
  await Enrolment.createMany(
    pupils.map(({ id }) => ({
      ...{ pupilId: id, groupId: group.id, kind: 'class' as const },
      startsOn: STARTS_ON,
    }))
  )
  const teacher = await createPerson('Prof', `Numéro ${rank}`)
  const subject = `Matière ${rank}`
  await createTeaching({ teacherId: teacher.id, groupId: group.id, subject, startsOn: STARTS_ON })
  const { id: courseId } = await findCourse(group.id, subject)
  return { teacher, courseId }
}

async function openSchool(client: ApiClient) {
  const draft = await createDraft(client)
  const classes = []
  for (let rank = 1; rank <= CLASSES; rank++) classes.push(await addClass(draft.yearId, rank))
  const courseIds = classes.map(({ courseId }) => courseId)
  await draft.split([HOUR], courseIds)
  const lessons = await draft.list()
  await publishDraft(
    draft.browser,
    draft.id,
    lessons
      .filter(({ courseId }: any) => courseIds.includes(courseId))
      .map(({ id }: any) => ({ id, weekday: 1, startMinute: 480 }))
  )
  const office = await signInStaff(client, 'school_life')
  at('08:05')
  await renewSession(client, office.browser, office.person.id)
  const teachers = []
  for (const { teacher, courseId } of classes) {
    const { id } = await Occurrence.query().where({ courseId, heldOn: '2026-10-05' }).firstOrFail()
    teachers.push({ browser: await signInAs(client, teacher.id), lessonId: id })
  }
  return { teachers, office }
}

test.group('Roll calls | eight o’clock in a school of 600 pupils', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('receives them all at once, while the school life looks at the day', async ({
    client,
    assert,
  }) => {
    const { teachers, office } = await openSchool(client)
    const startedAt = performance.now()
    const board = () => dataOf(office.browser, 'GET', '/api/attendance/days/2026-10-05')
    const looking = Promise.all(Array.from({ length: 5 }, board))
    await Promise.all(
      teachers.map(async ({ browser, lessonId }) => {
        const { pupils } = await dataOf(browser, 'GET', `/api/occurrences/${lessonId}/roll-call`)
        const marks = pupils.map(({ id }: any, index: number) =>
          entry(id, index < AWAY ? 'absent' : 'present')
        )
        await finish(browser, lessonId, sending(marks))
      })
    )
    await looking
    const elapsed = performance.now() - startedAt

    assert.lengthOf(await RollCall.query().whereNotNull('finishedAt'), CLASSES)
    assert.lengthOf(await Absence.all(), CLASSES * AWAY)
    const { absences } = await board()
    assert.lengthOf(absences, CLASSES * AWAY)
    assert.isBelow(elapsed, LONGEST_MS)
  }).timeout(120_000)
})
