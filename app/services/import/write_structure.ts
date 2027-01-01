import Course from '#models/course'
import Group from '#models/group'
import HeadTeacher from '#models/head_teacher'
import Room from '#models/room'
import { dayWithin } from '#services/calendar'
import CourseManager from '#services/course_manager'
import { findChange, type WriteContext } from '#services/import/write_context'
import { lockRow } from '#services/structure_change'
import { createSubject } from '#services/subject_creation'

/**
 * The import already asked for a proof
 */
const confirm = async () => {}

export async function writeSubjects(context: WriteContext) {
  for (const { ref, values } of context.pick('subject', 'add')) {
    const { id } = await createSubject(
      { name: values.name!, code: values.code ?? null },
      context.trx
    )
    context.created(ref, id)
  }
}

export async function writeGroups(context: WriteContext) {
  const { trx: client, year } = context
  for (const { ref, values } of context.pick('group', 'add')) {
    const { name, kind, levelRef: levelId = null, isWaiting = false } = values
    const group = { schoolYearId: year.id, name, kind, levelId, isWaiting }
    const { id } = await Group.create(group, { client })
    context.created(ref, id)
  }
  for (const { ref, values } of context.pick('group', 'change')) {
    const group = await lockRow(Group, ref!, client)
    await group.merge({ levelId: findChange(values, 'level')!.ref }).save()
  }
}

/**
 * The rules of the screens apply here too: who can teach, whose account starts
 * again, and the lines of the security log.
 */
export async function writeCourses(context: WriteContext) {
  const { trx, year, rights, author } = context
  const manager = new CourseManager(rights, author, trx, confirm)
  for (const { ref, values } of context.pick('course', 'add')) {
    const { id } = await manager.create(year.id, {
      subjectId: context.idOf(values.subjectRef),
      groupIds: [context.idOf(values.groupRef)],
      weeklyMinutes: values.weeklyMinutes ?? null,
      teachers: (values.teachers ?? []).map((one) => ({ teacherId: context.idOf(one.ref) })),
    })
    context.created(ref, id)
  }
  for (const { ref, values } of context.pick('course', 'change')) {
    const course = await Course.query({ client: trx })
      .where({ id: ref })
      .preload('groups')
      .preload('teachings')
      .firstOrFail()
    const minutes = findChange(values, 'weeklyMinutes')
    await manager.change(course.id, course.version, {
      subjectId: course.subjectId,
      groupIds: course.groups.map(({ id }) => id),
      weeklyMinutes: minutes ? (minutes.to as number) : course.weeklyMinutes,
      teachers: [
        ...course.teachings.map(({ id, teacherId }) => ({ id, teacherId })),
        ...(values.teachers ?? []).map((one) => ({ teacherId: context.idOf(one.ref) })),
      ],
    })
  }
}

/**
 * After the courses: only those who teach can be head teachers.
 */
export async function writeHeadTeachers(context: WriteContext) {
  const { trx: client, year, rights } = context
  const startsOn = dayWithin(year, rights.day)
  for (const { values } of context.pick('head_teacher', 'add')) {
    const groupId = context.idOf(values.groupRef)
    for (const { ref } of values.teachers ?? []) {
      await HeadTeacher.create({ groupId, teacherId: context.idOf(ref), startsOn }, { client })
    }
  }
}

export async function writeRooms(context: WriteContext) {
  const { trx: client } = context
  for (const { ref, values } of context.pick('room', 'add')) {
    const { name, siteRef: siteId, capacity, typeIds = [] } = values
    const room = await Room.create({ name, siteId, capacity }, { client })
    await room.related('types').attach(typeIds, client)
    context.created(ref, room.id)
  }
  for (const { ref, values } of context.pick('room', 'change')) {
    const room = await lockRow(Room, ref!, client)
    const capacity = findChange(values, 'capacity')
    if (capacity) await room.merge({ capacity: capacity.to as number }).save()
    if (findChange(values, 'types')) {
      await room.related('types').sync(values.typeIds ?? [], true, client)
    }
  }
}
