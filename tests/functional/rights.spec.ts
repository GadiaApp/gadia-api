import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { GADIA } from '#contracts/sign_in'
import { ACTIONS, type Action } from '#contracts/rights'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship, { type GuardianAccess } from '#models/guardianship'
import Level from '#models/level'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import Teaching from '#models/teaching'
import EnrolmentService from '#services/enrolment_service'
import GuardianshipService from '#services/guardianship_service'
import RightsService from '#services/rights_service'
import { createPerson } from '#tests/helpers/people'
import { createReferenceSchool } from '#tests/helpers/school'
import { createTeaching, findSubject } from '#tests/helpers/courses'
import {
  DAY,
  drawSchool,
  expectedPupils,
  randomFrom,
  saveSchool,
} from '#tests/helpers/school_oracle'

const service = new RightsService()
const PUPIL_ACTIONS = ACTIONS.filter((action) => /^(pupil|person|family)/.test(action))

async function visible(personId: string, day = DAY, action: Action = 'pupil.identity') {
  const rights = await service.load(personId, day, GADIA)
  const people = await Person.query().where(rights.pupils(action)).orderBy('firstName')
  return people.map(({ firstName }) => firstName)
}

async function giveRole(role: StaffRoleName, levelId?: string) {
  const person = await createPerson('Staff', role)
  const row = await StaffRole.create({ personId: person.id, role, startsOn: '2026-09-01' })
  if (levelId) await row.related('levels').attach([levelId])
  return person
}

test.group('Rights | table', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  const ALL = ['Léa', 'Nina', 'Oscar', 'Paul']
  const TABLE: Record<string, Partial<Record<Action, string[] | true>>> = {
    'pupil': {
      'absence.follow': ['Oscar'],
      'record.follow': ['Oscar'],
      'pupil.identity': ['Oscar'],
      'pupil.record': ['Oscar'],
      'pupil.timetable': ['Oscar'],
    },
    'guardian (full)': {
      'absence.follow': ['Oscar'],
      'record.follow': ['Oscar'],
      'absence.justify': ['Oscar'],
      'record.sign': ['Oscar'],
      'photo.allow': ['Oscar'],
      'pupil.identity': ['Oscar'],
      'pupil.record': ['Oscar'],
      'pupil.timetable': ['Oscar'],
    },
    'guardian (follow)': {
      'absence.follow': ['Oscar'],
      'record.follow': ['Oscar'],
      'pupil.identity': ['Oscar'],
      'pupil.record': ['Oscar'],
      'pupil.timetable': ['Oscar'],
    },
    'guardian (none)': {},
    'teacher': {
      'pupil.identity': ['Léa', 'Nina'],
      'pupil.timetable': ['Léa', 'Nina'],
      'attendance.call': ['Léa', 'Nina'],
      'record.write': ['Léa', 'Nina'],
      'support.apply': ['Léa', 'Nina'],
      'photo.view': ['Léa', 'Nina'],
      'lesson.note': true,
      'lesson.room': true,
      'lesson.take': true,
      'room.book': true,
      'structure.view': true,
      'timetable.view': true,
    },
    'nobody': {},
    'supervisor': {
      'pupil.identity': ALL,
      'pupil.guardians': ALL,
      'structure.view': true,
      'timetable.view': true,
      'lesson.take': true,
      'pupil.timetable': ALL,
      'attendance.day': ALL,
      'attendance.study': ALL,
      'record.write': ALL,
      'photo.view': ALL,
      'detention.watch': ALL,
    },
    'school_life': {
      'pupil.identity': ALL,
      'pupil.record': ALL,
      'pupil.guardians': ALL,
      'person.update': ALL,
      'family_account.manage': ALL,
      'pupil.enrol': ALL,
      'placement.prepare': ALL,
      'form.manage': ALL,
      'structure.view': true,
      'timetable.view': true,
      'pupil.timetable': ALL,
      'timetable.change': true,
      'lesson.take': true,
      'room.book': true,
      'attendance.call': ALL,
      'attendance.correct': ALL,
      'attendance.day': ALL,
      'attendance.study': ALL,
      'attendance.handle': ALL,
      'display.write': true,
      'alert.start': true,
      'record.write': ALL,
      'photo.view': ALL,
      'photo.change': ALL,
      'record.handle': ALL,
      'detention.watch': ALL,
      'support.manage': ALL,
    },
    'management': {
      'pupil.identity': ALL,
      'pupil.record': ALL,
      'pupil.guardians': ALL,
      'person.update': ALL,
      'family_account.manage': ALL,
      'pupil.enrol': ALL,
      'placement.prepare': ALL,
      'form.manage': ALL,
      'class.manage': true,
      'log.read': true,
      'school.update': true,
      'structure.view': true,
      'timetable.build': true,
      'structure.manage': true,
      'import.run': true,
      'timetable.view': true,
      'pupil.timetable': ALL,
      'timetable.change': true,
      'lesson.take': true,
      'room.book': true,
      'attendance.call': ALL,
      'attendance.correct': ALL,
      'attendance.day': ALL,
      'attendance.study': ALL,
      'attendance.handle': ALL,
      'attendance.settings': true,
      'absence.reason': true,
      'display.manage': true,
      'display.write': true,
      'alert.start': true,
      'alert.end': true,
      'alert.manage': true,
      'record.write': ALL,
      'photo.view': ALL,
      'photo.change': ALL,
      'photo.import': ALL,
      'record.handle': ALL,
      'sanction.pronounce': ALL,
      'detention.watch': ALL,
      'support.manage': ALL,
    },
    'admin': {
      'pupil.identity': ALL,
      'family_account.manage': ALL,
      'staff.manage': true,
      'log.read': true,
      'school.update': true,
      'rights.adjust': true,
      'sign_in.adjust': true,
      'structure.view': true,
      'structure.manage': true,
      'timetable.view': true,
      'display.manage': true,
      'alert.manage': true,
    },
  }

  async function personWho(kind: string): Promise<string> {
    const { classB, classmateOfPaul } = await createReferenceSchool()
    if (kind === 'pupil') return classmateOfPaul.id
    if (kind in { supervisor: 1, school_life: 1, management: 1, admin: 1 }) {
      const { id } = await giveRole(kind as StaffRoleName)
      return id
    }
    const { id } = await createPerson('Someone')
    if (kind === 'teacher') {
      const link = { teacherId: id, groupId: classB.id, subject: 'Anglais' }
      await createTeaching({ ...link, startsOn: '2026-09-01' })
    }
    const access = /\((\w+)\)/.exec(kind)?.[1] as GuardianAccess | undefined
    if (access) {
      const link = { pupilId: classmateOfPaul.id, guardianId: id, access, from: '2026-09-01' }
      await new GuardianshipService().setAccess(link)
    }
    return id
  }

  for (const [kind, expected] of Object.entries(TABLE)) {
    test(`gives a ${kind} nothing more than expected`, async ({ assert }) => {
      const personId = await personWho(kind)
      const rights = await service.load(personId, DAY, GADIA)
      for (const action of ACTIONS) {
        assert.equal(rights.can(action), action in expected, action)
        const pupils = expected[action]
        if (pupils === true) continue
        assert.deepEqual(await visible(personId, DAY, action), pupils ?? [], action)
      }
    })
  }
})

test.group('Rights | reference cases', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('show both classes of a shared course, and nothing before it has groups', async ({
    assert,
  }) => {
    const { classB, classOfPaul } = await createReferenceSchool()
    const { id: teacherId } = await createPerson('Someone')
    const { schoolYearId } = classB
    const { id: subjectId } = await findSubject('EPS')
    const course = await Course.create({ schoolYearId, subjectId })
    await Teaching.create({ teacherId, courseId: course.id, startsOn: '2026-09-01' })
    assert.deepEqual(await visible(teacherId), [])

    const link = { school_year_id: schoolYearId }
    await course.related('groups').attach({ [classB.id]: link, [classOfPaul.id]: link })
    assert.deepEqual(await visible(teacherId), ['Léa', 'Nina', 'Oscar', 'Paul'])
  })

  test('make a teacher and a mother of Mrs Martin', async ({ assert }) => {
    const { martin, paul, lea, pupilOfMartin, classmateOfPaul, classB, classOfPaul } =
      await createReferenceSchool()
    assert.deepEqual(await visible(martin.id), ['Léa', 'Nina', 'Paul'])
    assert.deepEqual(await visible(martin.id, DAY, 'pupil.record'), ['Léa', 'Paul'])

    const rights = await service.load(martin.id, DAY, GADIA)
    assert.sameMembers(rights.roles, ['guardian', 'teacher'])
    for (const { id } of [paul, lea, pupilOfMartin]) {
      assert.isNotNull(await rights.explain('pupil.identity', id))
    }
    assert.isNull(await rights.explain('pupil.identity', classmateOfPaul.id))
    assert.isNull(await rights.explain('pupil.record', pupilOfMartin.id))
    assert.isNotNull(await rights.explainGroup('pupil.identity', classB.id))
    assert.isNull(await rights.explainGroup('pupil.identity', classOfPaul.id))
    const groups = await Group.query().where(rights.groups('pupil.identity'))
    assert.deepEqual(
      groups.map(({ name }) => name),
      ['2de B']
    )
  })

  test('let the substitute in during their dates only', async ({ assert }) => {
    const { substitute } = await createReferenceSchool()
    assert.isEmpty(await visible(substitute.id, '2027-03-02'))
    assert.deepEqual(await visible(substitute.id, '2027-03-03'), ['Léa', 'Nina'])
    assert.deepEqual(await visible(substitute.id, '2027-03-21'), ['Léa', 'Nina'])
    assert.isEmpty(await visible(substitute.id, '2027-03-22'))
  })

  test('keep the reading of a guardian who only follows', async ({ assert }) => {
    const { martin, paul } = await createReferenceSchool()
    const change = { pupilId: paul.id, guardianId: martin.id, from: DAY }
    await new GuardianshipService().setAccess({ ...change, access: 'follow' })
    const rights = await service.load(martin.id, DAY, GADIA)
    assert.isNotNull(await rights.explain('pupil.record', paul.id))
    await new GuardianshipService().setAccess({ ...change, access: 'none' })
    assert.deepEqual(await visible(martin.id), ['Léa', 'Nina'])
  })

  test('hide a pupil who left from their teachers, and from themselves after the year', async ({
    assert,
  }) => {
    const { martin, pupilOfMartin, classB } = await createReferenceSchool()
    const { id: manager } = await giveRole('management')
    const link = { pupilId: pupilOfMartin.id, groupId: classB.id }
    await new EnrolmentService().leave({ ...link, on: DAY })
    assert.include(await visible(martin.id, DAY), 'Nina')
    assert.notInclude(await visible(martin.id, '2026-10-02'), 'Nina')
    assert.include(await visible(manager, '2026-10-02'), 'Nina')
    assert.deepEqual(await visible(pupilOfMartin.id, '2027-08-31'), ['Nina'])
    assert.isEmpty(await visible(pupilOfMartin.id, '2027-09-01'))
  })

  test('stop with the school year, even without a last day', async ({ assert }) => {
    const { martin } = await createReferenceSchool()
    await Teaching.query().update({ endsOn: null })
    await Enrolment.query().update({ endsOn: null })
    await Guardianship.query().delete()
    assert.deepEqual(await visible(martin.id, '2027-08-31'), ['Léa', 'Nina'])
    assert.isEmpty(await visible(martin.id, '2027-09-01'))
    const { roles } = await service.load(martin.id, '2027-09-01', GADIA)
    assert.isEmpty(roles)
  })

  test('limit a school life role to its levels', async ({ assert }) => {
    const { pupilOfMartin, classB } = await createReferenceSchool()
    const seconde = await Level.findByOrFail('name', 'Seconde')
    const premiere = await Level.create({ name: 'Première', position: 2 })
    await Group.query().where('name', '1re A').update({ levelId: premiere.id })
    const { id } = await giveRole('school_life', seconde.id)
    assert.deepEqual(await visible(id), ['Léa', 'Nina'])
    assert.deepEqual(await visible(id, '2026-08-31'), [])
    const rights = await service.load(id, DAY, GADIA)
    const groups = await Group.query().where(rights.groups('pupil.identity')).orderBy('name')
    assert.deepEqual(
      groups.map(({ name }) => name),
      ['2de A', '2de B', 'Espagnol 1']
    )
    await new EnrolmentService().leave({
      pupilId: pupilOfMartin.id,
      groupId: classB.id,
      on: DAY,
    })
    assert.deepEqual(await visible(id, '2026-10-02'), ['Léa'])
  })

  test('show the members of a mixed group, not their classes', async ({ assert }) => {
    const { lea, paul } = await createReferenceSchool()
    const spanish = await Group.findByOrFail('name', 'Espagnol 1')
    for (const { id: pupilId } of [lea, paul]) {
      await new EnrolmentService().enrol({ pupilId, groupId: spanish.id, from: '2026-09-01' })
    }
    const { id: teacherId } = await createPerson('Someone')
    const link = { teacherId, groupId: spanish.id, subject: 'Espagnol' }
    await createTeaching({ ...link, startsOn: '2026-09-01' })
    assert.deepEqual(await visible(teacherId), ['Léa', 'Paul'])
  })
})

test.group('Rights | drawn schools', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('give the same pupils as a separate computation', async ({ assert }) => {
    const first = Number(process.env.RIGHTS_SEED ?? Date.now() % 1_000_000)
    let compared = 0
    for (let seed = first; seed < first + 200; seed++) {
      const school = drawSchool(randomFrom(seed))
      const trx = await db.transaction()
      try {
        await saveSchool(school, trx)
        for (const { id } of school.people) {
          const rights = await service.load(id, DAY, GADIA, trx)
          for (const action of PUPIL_ACTIONS) {
            const rows = await Person.query({ client: trx }).where(rights.pupils(action))
            const found = rows.map((row) => row.id).sort()
            const expected = expectedPupils(school, id, action)
            assert.deepEqual(found, expected, `RIGHTS_SEED=${seed} ${action}`)
            compared += expected.length
          }
        }
      } finally {
        await trx.rollback()
      }
    }
    assert.isAbove(compared, 1000)
    assert.lengthOf(await SchoolYear.all(), 0)
  }).timeout(60_000)
})
