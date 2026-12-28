import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import SecurityEvent from '#models/security_event'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import RoomType from '#models/room_type'
import { createDraft, HOUR } from '#tests/helpers/timetables'

test.group('Shared hours | drafts', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function setup(client: Parameters<typeof createDraft>[0]) {
    const draft = await createDraft(client)
    const { browser, course, martin, substitute } = draft
    const url = `/api/courses/${course.id}`
    const read = () => dataOf(browser, 'GET', url)
    const share = async (values: object, minutes: (number | null)[]) => {
      const { version, teachers, groups, subject } = await read()
      const kept = teachers.filter(({ teacher }: any) => teacher.id === martin.id)
      const body = {
        version,
        subjectId: subject.id,
        groupIds: groups.map(({ id }: any) => id),
        weeklyMinutes: 240,
        teachers: [
          { id: kept[0].id, teacherId: martin.id, weeklyMinutes: minutes[0] },
          { teacherId: substitute.id, weeklyMinutes: minutes[1] },
        ],
        ...values,
      }
      return codeOf(browser, 'PUT', url, body)
    }
    const minutesOf = async () => {
      const lessons = await draft.list()
      const total = (id: string) =>
        lessons
          .filter(({ teacherIds }: any) => teacherIds?.length === 1 && teacherIds[0] === id)
          .reduce((sum: number, { countedMinutes }: any) => sum + countedMinutes, 0)
      return [total(martin.id), total(substitute.id)]
    }
    return { ...draft, readCourse: read, share, minutesOf }
  }

  test('each lesson gets one of the teachers', async ({ client, assert }) => {
    const { share, split, minutesOf, readCourse } = await setup(client)
    assert.isNull(await share({ sharesHours: true }, [180, 60]))
    const { sharesHours, teachers } = await readCourse()
    assert.isTrue(sharesHours)
    assert.includeMembers(
      teachers.map(({ weeklyMinutes }: any) => weeklyMinutes),
      [180, 60]
    )
    assert.isNull(await split([{ ...HOUR, count: 2 }]))
    assert.isNull(await split([{ ...HOUR, count: 2 }]))
    assert.deepEqual(await minutesOf(), [180, 60])
  })

  test('teachers who work together all keep the lessons', async ({ client, assert }) => {
    const { share, split, list } = await setup(client)
    assert.isNull(await share({}, [null, null]))
    assert.isNull(await split([{ ...HOUR, count: 2 }]))
    const lessons = await list()
    assert.deepEqual(
      lessons.map(({ teacherIds }: any) => teacherIds),
      [null, null]
    )
  })

  test('new hours alone are not a new access to the pupils', async ({ client, assert }) => {
    const { browser, readCourse, share, course } = await setup(client)
    assert.isNull(await share({ sharesHours: true }, [180, 60]))
    const count = async () => {
      const events = await SecurityEvent.query().where('kind', 'teaching_changed')
      return events.length
    }
    const before = await count()
    const { version, teachers, groups, subject } = await readCourse()
    const body = {
      version,
      subjectId: subject.id,
      groupIds: groups.map(({ id }: any) => id),
      teachers: teachers.map(({ id, teacher }: any) => ({
        id,
        teacherId: teacher.id,
        weeklyMinutes: 120,
      })),
    }
    assert.isNull(await codeOf(browser, 'PUT', `/api/courses/${course.id}`, body))
    assert.equal(await count(), before)
  })
})

test.group('Rooms of a lesson | drafts', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a lesson needs a room until somebody says it does not', async ({ client, assert }) => {
    const { browser, split, list } = await createDraft(client)
    const type = await RoomType.create({ name: 'Laboratoire' })
    await split([HOUR])
    const change = async (values: object) => {
      const [{ id, version }] = await list()
      assert.isNull(await codeOf(browser, 'PATCH', `/api/lessons/${id}`, { version, ...values }))
      const [{ needsRoom, roomTypeId }] = await list()
      return [needsRoom, roomTypeId]
    }
    assert.deepEqual(await change({}), [true, null])
    assert.deepEqual(await change({ roomTypeId: type.id }), [true, type.id])
    assert.deepEqual(await change({ needsRoom: false }), [false, null])
    assert.deepEqual(await change({ roomTypeId: type.id }), [true, type.id])
  })
})
