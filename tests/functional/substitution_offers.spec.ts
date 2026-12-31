import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import DataAccess from '#models/data_access'
import Occurrence from '#models/occurrence'
import SchoolSettings from '#models/school_settings'
import SecurityEvent from '#models/security_event'
import StaffRole from '#models/staff_role'
import SubstitutionOffer from '#models/substitution_offer'
import type Person from '#models/person'
import AttendancePurgeService from '#services/attendance/attendance_purge_service'
import openSubstitutions from '#services/displays/panels/open_substitutions'
import SchoolDay from '#services/displays/school_day'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import { goTo, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const OWN = '/api/substitution-offers'
const SETTING = '/api/settings/substitution-offers'

/**
 * Mrs Martin is away on Monday. Zoé and Inès are free at eight.
 */
async function setup(client: ApiClient, isOn = true) {
  const day = await publishDay(client)
  const head = await signInStaff(client, 'management')
  if (isOn) await head.browser.send('PUT', SETTING, { isOn })
  await day.declare(day.martin.id)
  const lesson = await day.lessonOf(day.courses.maths.id)
  const { browser: school } = day.school
  const offer = async (people: Person[], values: object = {}) => {
    const { version } = await Occurrence.findOrFail(lesson.id)
    const teacherIds = people.map(({ id }) => id)
    const body = { version, isUrgent: true, absentId: day.martin.id, teacherIds, ...values }
    return codeOf(school, 'PUT', `/api/occurrences/${lesson.id}/offer`, body)
  }
  const comeAs = async (person: Person) => {
    const browser = await signInAs(client, person.id)
    const list = async () => {
      const { offers } = await dataOf(browser, 'GET', OWN)
      return offers
    }
    const answer = async (kind: 'take' | 'decline') => {
      const { id } = await SubstitutionOffer.firstOrFail()
      return codeOf(browser, 'POST', `${OWN}/${id}/${kind}`)
    }
    return { browser, list, answer }
  }
  const teachersOf = async () => {
    const found = await Occurrence.query().where('id', lesson.id).preload('teachers').firstOrFail()
    return found.teachers.map(({ id }) => id)
  }
  const readOffers = () => dataOf(school, 'GET', `/api/days/${MONDAY}/offers`)
  return { ...day, head, lesson, offer, comeAs, teachersOf, readOffers, schoolBrowser: school }
}

test.group('Substitution offers', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('give the lesson to the first one who accepts', async ({ client, assert }) => {
    const { zoe, ines, martin, lesson, offer, comeAs, teachersOf } = await setup(client)
    assert.isNull(await offer([zoe, ines]))
    assert.deepEqual(await teachersOf(), [martin.id])
    const [first, second] = [await comeAs(zoe), await comeAs(ines)]
    const [shown] = await first.list()
    assert.containsSubset(shown, {
      isTaken: false,
      lesson: { date: MONDAY, startMinute: 480, groups: ['2de B'] },
    })
    assert.notInclude(JSON.stringify(shown), 'Martin')
    assert.isNull(await first.answer('take'))
    assert.deepEqual(await teachersOf(), [zoe.id])
    assert.equal(await second.answer('take'), 'E_OFFER_TAKEN')
    const [left] = await second.list()
    assert.isTrue(left.isTaken)
    assert.isEmpty(await first.list())

    const event = await SecurityEvent.findByOrFail('kind', 'substitute_named')
    assert.deepEqual([event.personId, event.actorId], [zoe.id, zoe.id])
    const access = await DataAccess.query()
      .where({ targetId: lesson.id, personId: zoe.id, isChange: true })
      .firstOrFail()
    assert.equal(access.action, 'lesson.take')
  })

  test('are taken once, when two teachers answer together', async ({ client, assert }) => {
    const { zoe, ines, offer, comeAs, teachersOf } = await setup(client)
    await offer([zoe, ines])
    const both = [await comeAs(zoe), await comeAs(ines)]
    const codes = await Promise.all(both.map(({ answer }) => answer('take')))
    assert.sameMembers(codes, [null, 'E_OFFER_TAKEN'])
    assert.lengthOf(await teachersOf(), 1)
  })

  test('are only answered by those who were asked', async ({ client, assert }) => {
    const { zoe, ines, offer, comeAs, teachersOf, martin } = await setup(client)
    await offer([zoe])
    const other = await comeAs(ines)
    assert.isEmpty(await other.list())
    assert.equal(await other.answer('take'), 'E_OFFER_NOT_FOUND')
    assert.equal(await other.answer('decline'), 'E_OFFER_NOT_FOUND')
    assert.deepEqual(await teachersOf(), [martin.id])
  })

  test('tell the school who cannot come, and when to decide', async ({ client, assert }) => {
    const { zoe, ines, offer, comeAs, readOffers, lesson } = await setup(client)
    await offer([zoe, ines])
    const teacher = await comeAs(zoe)
    assert.isNull(await teacher.answer('decline'))
    assert.isEmpty(await teacher.list())
    const { isOn, offers } = await readOffers()
    assert.isTrue(isOn)
    assert.containsSubset(offers[0], { lessonId: lesson.id, isLate: false })
    const declined = Object.fromEntries(
      offers[0].teachers.map((one: any) => [one.id, one.hasDeclined])
    )
    assert.deepEqual(declined, { [zoe.id]: true, [ines.id]: false })
    goTo('2026-10-05T07:05:00Z')
    const { browser } = await signInStaff(client, 'school_life')
    const { offers: soon } = await dataOf(browser, 'GET', `/api/days/${MONDAY}/offers`)
    assert.isTrue(soon[0].isLate)
  })

  test('no longer hold: {$self}')
    .with(['moved', 'cancelled', 'given', 'withdrawn', 'right lost', 'account disabled'] as const)
    .run(async ({ client, assert }, reason) => {
      const day = await setup(client)
      const { zoe, ines, martin, offer, comeAs, act, lesson, school, teachersOf } = day
      await offer([zoe])
      const teacher = await comeAs(zoe)
      if (reason === 'moved') {
        assert.isNull(await act('PUT', lesson, 'place', { day: '2026-10-06', startMinute: 480 }))
      } else if (reason === 'cancelled') await act('PUT', lesson, 'cancellation')
      else if (reason === 'given') {
        await act('PUT', lesson, 'substitute', { teacherId: ines.id, absentId: martin.id })
      } else if (reason === 'withdrawn') {
        const { version } = await Occurrence.findOrFail(lesson.id)
        const path = `/api/occurrences/${lesson.id}/offer`
        const body = { version, isUrgent: true }
        const { id } = await SubstitutionOffer.firstOrFail()
        assert.isNull(await codeOf(day.schoolBrowser, 'DELETE', path, body))
        const code = await codeOf(teacher.browser, 'POST', `${OWN}/${id}/take`)
        assert.equal(code, 'E_OFFER_NOT_FOUND')
        return
      } else if (reason === 'right lost') {
        await StaffRole.query().where('personId', school.person.id).delete()
      } else
        await Account.query().where('personId', school.person.id).update({ status: 'disabled' })
      const before = await teachersOf()
      assert.equal(await teacher.answer('take'), 'E_OFFER_GONE')
      assert.deepEqual(await teachersOf(), before)
    })

  test('need a teacher who is still free', async ({ client, assert }) => {
    const { zoe, ali, offer, comeAs, declare } = await setup(client)
    assert.equal(await offer([zoe, ali]), 'E_LESSON_CLASH')
    assert.isNull(await offer([zoe]))
    const teacher = await comeAs(zoe)
    await declare(zoe.id)
    assert.equal(await teacher.answer('take'), 'E_LESSON_CLASH')
  })

  test('replace the former one', async ({ client, assert }) => {
    const { zoe, ines, offer, comeAs } = await setup(client)
    await offer([zoe])
    assert.isNull(await offer([ines]))
    assert.lengthOf(await SubstitutionOffer.all(), 1)
    const former = await comeAs(zoe)
    assert.isEmpty(await former.list())
  })

  test('are off until the school wants them, and leave nothing behind', async ({
    client,
    assert,
  }) => {
    const { zoe, head, offer, comeAs, schoolBrowser, readOffers } = await setup(client, false)
    assert.equal(await offer([zoe]), 'E_OFFERS_OFF')
    const { isOn } = await readOffers()
    assert.isFalse(isOn)
    assert.equal(await codeOf(schoolBrowser, 'PUT', SETTING, { isOn: true }), 'E_RIGHT_MISSING')
    assert.isNull(await codeOf(head.browser, 'PUT', SETTING, { isOn: true }))
    await offer([zoe])
    assert.isNull(await codeOf(head.browser, 'PUT', SETTING, { isOn: false }))
    assert.isEmpty(await SubstitutionOffer.all())
    const teacher = await comeAs(zoe)
    assert.isEmpty(await teacher.list())
    const events = await SecurityEvent.query().where('kind', 'setting_changed').orderBy('createdAt')
    assert.deepEqual(
      events.map(({ detail }) => detail),
      ['substitution.offers on', 'substitution.offers off']
    )
  })

  test('show on a display without naming anybody', async ({ client, assert }) => {
    const { zoe, offer, comeAs } = await setup(client)
    await offer([zoe])
    goTo('2026-10-05T04:00:00Z')
    const read = async () => {
      const school = await SchoolDay.read()
      return openSubstitutions.read({}, { school, now: DateTime.now(), messages: [] })
    }
    const { lessons } = await read()
    assert.containsSubset(lessons, [{ day: MONDAY, startMinute: 480, groups: ['2de B'] }])
    assert.notMatch(JSON.stringify(lessons), /Martin|Leroy/)
    const teacher = await comeAs(zoe)
    await teacher.answer('take')
    const { lessons: left } = await read()
    assert.isEmpty(left)
  })

  test('are erased a month after the lesson', async ({ client, assert }) => {
    const { zoe, offer } = await setup(client)
    await offer([zoe])
    const purge = await app.container.make(AttendancePurgeService)
    await purge.run(DateTime.fromISO('2026-11-04T10:00:00Z'))
    assert.lengthOf(await SubstitutionOffer.all(), 1)
    await purge.run(DateTime.fromISO('2026-11-05T10:00:00Z'))
    assert.isEmpty(await SubstitutionOffer.all())
    const { offersSubstitutions } = await SchoolSettings.firstOrFail()
    assert.isTrue(offersSubstitutions)
  })
})
