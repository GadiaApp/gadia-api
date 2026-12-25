import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import StaffRole from '#models/staff_role'
import Teaching from '#models/teaching'
import { activeOn } from '#services/calendar'
import { createTeaching } from '#tests/helpers/courses'
import { createPerson, createStructure } from '#tests/helpers/people'

const CHECK = '23514'
const EXCLUSION = '23P01'
const FOREIGN_KEY = '23503'
const UNIQUE = '23505'

/**
 * Returns the PostgreSQL code of the refusal, or "accepted".
 */
async function outcome(write: Promise<unknown>) {
  return write.then(
    () => 'accepted',
    (error) => error.code
  )
}

test.group('People tables', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('refuses an end before the start', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: pupilId } = await createPerson()
    const { id: otherId } = await createPerson()
    const write = (endsOn: string) =>
      outcome(
        Enrolment.create({
          pupilId,
          groupId: classA.id,
          kind: 'class',
          startsOn: '2026-10-01',
          endsOn,
        })
      )
    assert.equal(await write('2026-09-30'), CHECK)
    assert.equal(await write('2026-10-01'), 'accepted')

    const role = { personId: pupilId, role: 'admin', startsOn: '2026-10-01' } as const
    assert.equal(await outcome(StaffRole.create({ ...role, endsOn: '2026-09-30' })), CHECK)
    const link = { pupilId, guardianId: otherId, access: 'full', startsOn: '2026-10-01' } as const
    assert.equal(await outcome(Guardianship.create({ ...link, endsOn: '2026-09-30' })), CHECK)
    const teaching = { teacherId: otherId, groupId: classA.id, subject: 'Maths' }
    assert.equal(
      await outcome(createTeaching({ ...teaching, startsOn: '2026-10-01', endsOn: '2026-09-30' })),
      CHECK
    )
  })

  test('refuses school years that overlap', async ({ assert }) => {
    await createStructure()
    const write = (startsOn: string) =>
      outcome(SchoolYear.create({ name: '2027-2028', startsOn, endsOn: '2028-08-31' }))
    assert.equal(await write('2027-08-31'), EXCLUSION)
    assert.equal(await write('2027-09-01'), 'accepted')
  })

  test('refuses two classes with the same name in a year', async ({ assert }) => {
    const { year } = await createStructure()
    const write = (kind: 'class' | 'group') =>
      outcome(Group.create({ schoolYearId: year.id, kind, name: '2de A' }))
    assert.equal(await write('class'), UNIQUE)
    assert.equal(await write('group'), 'accepted')
  })

  test('gives a pupil one class a day, and several groups', async ({ assert }) => {
    const { classA, classB, group: spanish } = await createStructure()
    const { id: pupilId } = await createPerson()
    const write = (target: Group, startsOn: string, endsOn: string) =>
      outcome(
        Enrolment.create({ pupilId, groupId: target.id, kind: target.kind, startsOn, endsOn })
      )
    assert.equal(await write(classA, '2026-09-01', '2026-11-10'), 'accepted')
    assert.equal(await write(classB, '2026-11-10', '2027-08-31'), EXCLUSION)
    assert.equal(await write(classB, '2026-11-11', '2027-08-31'), 'accepted')
    assert.equal(await write(spanish, '2026-09-01', '2026-12-31'), 'accepted')
    assert.equal(await write(spanish, '2026-12-31', '2027-08-31'), EXCLUSION)
    assert.equal(await write(spanish, '2027-01-01', '2027-08-31'), 'accepted')
  })

  test('refuses an enrolment that hides the kind of its group', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: pupilId } = await createPerson()
    const link = { pupilId, groupId: classA.id, startsOn: '2026-09-01' }
    assert.equal(await outcome(Enrolment.create({ ...link, kind: 'group' })), FOREIGN_KEY)
  })

  test('refuses the same teaching twice on a day', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: teacherId } = await createPerson()
    const write = (subject: string, startsOn: string) =>
      outcome(
        createTeaching({
          teacherId,
          groupId: classA.id,
          subject,
          startsOn,
          endsOn: startsOn,
        })
      )
    assert.equal(await write('Maths', '2026-09-01'), 'accepted')
    assert.equal(await write('Maths', '2026-09-01'), EXCLUSION)
    assert.equal(await write('Physics', '2026-09-01'), 'accepted')
    assert.equal(await write('Maths', '2026-09-02'), 'accepted')
  })

  test('refuses two levels of access on a day for a guardian', async ({ assert }) => {
    const { id: pupilId } = await createPerson()
    const { id: guardianId } = await createPerson()
    const { id: secondId } = await createPerson()
    const write = (person: string, access: 'full' | 'none', startsOn: string) =>
      outcome(
        Guardianship.create({ pupilId, guardianId: person, access, startsOn, endsOn: startsOn })
      )
    assert.equal(await write(guardianId, 'full', '2026-09-01'), 'accepted')
    assert.equal(await write(guardianId, 'none', '2026-09-01'), EXCLUSION)
    assert.equal(await write(guardianId, 'none', '2026-09-02'), 'accepted')
    assert.equal(await write(secondId, 'full', '2026-09-01'), 'accepted')
    assert.equal(await write(pupilId, 'full', '2026-09-01'), CHECK)
  })

  test('refuses the same staff role twice on a day', async ({ assert }) => {
    const { id: personId } = await createPerson()
    const write = (role: 'admin' | 'management', startsOn: string, endsOn: string | null) =>
      outcome(StaffRole.create({ personId, role, startsOn, endsOn }))
    assert.equal(await write('admin', '2026-09-01', '2026-10-01'), 'accepted')
    assert.equal(await write('admin', '2026-10-01', null), EXCLUSION)
    assert.equal(await write('management', '2026-09-01', null), 'accepted')
    assert.equal(await write('admin', '2026-11-01', null), 'accepted')
  })

  test('refuses an unusable account', async ({ assert }) => {
    const write = async (attributes: Partial<Account>) => {
      const { id: personId } = await createPerson()
      return outcome(Account.create({ personId, login: 'paul.martin', ...attributes }))
    }
    assert.equal(await write({ status: 'active' }), CHECK)
    assert.equal(await write({ login: 'Paul.Martin' }), CHECK)
    assert.equal(await write({ login: 'paul martin' }), CHECK)
    assert.equal(await write({ login: '' }), CHECK)
    assert.equal(await write({}), 'accepted')
    assert.equal(await write({}), UNIQUE)
    assert.equal(await write({ login: 'anne', status: 'active', passwordHash: 'hash' }), 'accepted')

    const account = await Account.findByOrFail('login', 'paul.martin')
    const second = { personId: account.personId, login: 'other' }
    assert.equal(await outcome(Account.create(second)), UNIQUE)
  })

  test('refuses values outside the lists', async ({ assert }) => {
    const { id: personId } = await createPerson()
    const role = { personId, role: 'king' as any, startsOn: '2026-09-01' }
    assert.equal(await outcome(StaffRole.create(role)), CHECK)
    const account = { personId, login: 'anne', status: 'open' as any }
    assert.equal(await outcome(Account.create(account)), CHECK)
  })

  test('keeps a person who has links', async ({ assert }) => {
    const { classA } = await createStructure()
    const pupil = await createPerson()
    const alone = await createPerson()
    await Enrolment.create({
      pupilId: pupil.id,
      groupId: classA.id,
      kind: 'class',
      startsOn: '2026-09-01',
    })
    assert.equal(await outcome(pupil.delete()), FOREIGN_KEY)
    assert.equal(await outcome(alone.delete()), 'accepted')
    const unknown = { personId: randomUUID(), login: 'nobody' }
    assert.equal(await outcome(Account.create(unknown)), FOREIGN_KEY)
  })

  test('counts the first and the last day of a link', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: teacherId } = await createPerson()
    const teaching = { teacherId, groupId: classA.id, startsOn: '2027-03-03' }
    await createTeaching({ ...teaching, subject: 'Maths', endsOn: '2027-03-21' })
    await createTeaching({ ...teaching, subject: 'Physics' })

    const count = async (day: string) => {
      const rows = await activeOn(Teaching.query(), day)
      return rows.length
    }
    assert.equal(await count('2027-03-02'), 0)
    assert.equal(await count('2027-03-03'), 2)
    assert.equal(await count('2027-03-21'), 2)
    assert.equal(await count('2027-03-22'), 1)
  })

  test('reads the links of a person, with plain dates', async ({ assert }) => {
    const { classA, year, level } = await createStructure()
    const pupil = await createPerson()
    const parent = await createPerson('Anne')
    await Enrolment.create({
      pupilId: pupil.id,
      groupId: classA.id,
      kind: 'class',
      startsOn: '2026-09-01',
    })
    await Guardianship.create({
      pupilId: pupil.id,
      guardianId: parent.id,
      access: 'full',
      startsOn: '2026-09-01',
    })

    const found = await Person.query()
      .where('id', pupil.id)
      .preload('enrolments', (query) =>
        query.preload('group', (inner) => inner.preload('level').preload('schoolYear'))
      )
      .preload('guardians')
      .firstOrFail()
    assert.equal(found.enrolments[0].startsOn, '2026-09-01')
    assert.isNull(found.enrolments[0].endsOn)
    assert.equal(found.enrolments[0].group.level.id, level.id)
    assert.equal(found.enrolments[0].group.schoolYear.id, year.id)
    assert.equal(found.guardians[0].guardianId, parent.id)

    await parent.load('wards')
    assert.equal(parent.wards[0].pupilId, pupil.id)
  })

  test('never sends the password of an account', async ({ assert }) => {
    const { id: personId } = await createPerson()
    const values = { personId, login: 'anne', passwordHash: 'secret', status: 'active' } as const
    const account = await Account.create(values)
    assert.notInclude(JSON.stringify(account), 'secret')
    assert.equal(account.toJSON().login, 'anne')
  })
})
