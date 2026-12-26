import { randomUUID } from 'node:crypto'
import Enrolment from '#models/enrolment'
import type { GroupKind } from '#models/group'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import SecurityEvent from '#models/security_event'
import AccountService from '#services/account_service'
import { bulkInsert } from '#services/bulk_insert'
import { dayWithin } from '#services/calendar'
import { isOnlyLent, refuseLastingGain } from '#services/lasting_gain'
import { endSchooling } from '#services/departure'
import EnrolmentService from '#services/enrolment_service'
import type { PlanItem, Ref } from '#services/import/plan_types'
import { findChange, type WriteContext } from '#services/import/write_context'
import { sealStaffNumber } from '#services/staff_number'
import { addSubjectTeachers } from '#services/subject_teachers'

const PLACE = 'className'

/**
 * Creates the people of the files, with an account that nobody can use before
 * the school prints a code.
 */
export async function writeNewPeople(context: WriteContext) {
  const { trx } = context
  const items = (['pupil', 'guardian', 'teacher'] as const).flatMap((subject) =>
    context.pick(subject, 'add')
  )
  const rows = items.map(({ ref, values }) => {
    const { firstName, lastName, staffNumber, ...others } = values.person!
    const id = randomUUID()
    context.created(ref, id)
    const sealed = staffNumber && sealStaffNumber(id, staffNumber)
    return { id, firstName: firstName!, lastName: lastName!, ...others, staffNumber: sealed }
  })
  await bulkInsert(Person, rows, trx)
  await new AccountService().create(
    rows.map(({ id }) => id),
    trx
  )
}

export async function writeRecords(context: WriteContext) {
  const items = (['pupil', 'guardian', 'teacher'] as const).flatMap((subject) =>
    context.pick(subject, 'change')
  )
  const people = await Person.query({ client: context.trx }).whereIn(
    'id',
    items.map(({ ref }) => ref!)
  )
  const byId = new Map(people.map((person) => [person.id, person]))
  for (const { ref, values } of items) {
    const changes = (values.changes ?? []).filter(({ field }) => field !== PLACE)
    if (changes.length === 0) continue
    const fields = Object.fromEntries(
      changes.map(({ field, to }) => [
        field,
        field === 'staffNumber' ? sealStaffNumber(ref!, String(to)) : to,
      ])
    )
    await byId.get(ref!)!.merge(fields).save()
  }
}

/**
 * Newcomers are written together. The others may already have a place, which
 * ends the day before.
 */
export async function writeEnrolments(context: WriteContext) {
  const { trx, year, rights } = context
  const service = new EnrolmentService()
  const from = dayWithin(year, rights.day)
  const rows: { pupilRef: Ref; groupRef: Ref; kind: GroupKind }[] = []
  for (const { ref: pupilRef, values } of context.pick('pupil', 'add')) {
    const { classRef, groups = [] } = values
    if (classRef) rows.push({ pupilRef: pupilRef!, groupRef: classRef, kind: 'class' })
    for (const { ref: groupRef } of groups) {
      rows.push({ pupilRef: pupilRef!, groupRef, kind: 'group' })
    }
  }

  const joined: { pupilRef: Ref; groupRef: Ref }[] = []
  for (const { ref: pupilRef, values } of context.pick('pupil', 'change')) {
    await moveToClass(context, { ref: pupilRef, values }, from)
    for (const { ref: groupRef } of values.groups ?? []) {
      joined.push({ pupilRef: pupilRef!, groupRef })
    }
  }
  for (const { values } of context.pick('membership', 'add')) {
    const link = { pupilRef: values.pupilRef!, groupRef: values.groupRef! }
    if (context.isNew(link.pupilRef)) rows.push({ ...link, kind: 'group' })
    else joined.push(link)
  }

  const links = rows.map(({ pupilRef, groupRef, kind }) => ({
    id: randomUUID(),
    pupilId: context.idOf(pupilRef),
    groupId: context.idOf(groupRef),
    kind,
    startsOn: from,
    endsOn: year.endsOn,
  }))
  await bulkInsert(Enrolment, links, trx)
  for (const { pupilRef, groupRef } of joined) {
    const link = { pupilId: context.idOf(pupilRef), groupId: context.idOf(groupRef), from }
    await service.enrol(link, trx)
  }
}

/**
 * Someone who only arrives later goes straight to the new class on that day.
 */
async function moveToClass(
  context: WriteContext,
  { ref, values }: Pick<PlanItem, 'ref' | 'values'>,
  day: string
) {
  const target = findChange(values, PLACE)
  if (!target) return
  const { trx: client, year } = context
  const pupilId = context.idOf(ref)
  const current = await Enrolment.query({ client })
    .where({ pupilId, kind: 'class' })
    .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
    .whereHas('group', (group) => group.where('schoolYearId', year.id))
    .orderBy('startsOn')
    .first()
  const from = current && current.startsOn > day ? current.startsOn : day
  const move = { pupilId, groupId: context.idOf(target.ref), from }
  await new EnrolmentService().changeClass(move, client)
}

/**
 * Links guardians and pupils. Without an answer of the school, a guardian sees
 * nothing.
 */
export async function writeGuardians(context: WriteContext) {
  const { trx, rights, author } = context
  const links = context.pick('link', 'add').map(({ values }) => ({
    id: randomUUID(),
    pupilId: context.idOf(values.pupilRef),
    guardianId: context.idOf(values.guardianRef),
    access: values.access ?? ('none' as const),
    startsOn: rights.day,
    endsOn: null,
  }))
  await bulkInsert(Guardianship, links, trx)
  const events = links.map(({ guardianId, access }) => ({
    id: randomUUID(),
    kind: 'guardian_access_changed' as const,
    personId: guardianId,
    actorId: author.actorId,
    detail: access,
  }))
  await bulkInsert(SecurityEvent, events, trx)
}

export async function writeTeachers(context: WriteContext) {
  const bySubject = new Map<string, string[]>()
  for (const { ref, values } of [
    ...context.pick('teacher', 'add'),
    ...context.pick('teacher', 'change'),
  ]) {
    for (const subject of values.subjects ?? []) {
      const id = context.idOf(subject.ref)
      bySubject.set(id, [...(bySubject.get(id) ?? []), context.idOf(ref)])
    }
  }
  for (const [subjectId, teacherIds] of bySubject) {
    await addSubjectTeachers(subjectId, teacherIds, context.trx)
  }
}

/**
 * Ends the schooling of those who are absent from the file, when the school
 * gave their last day. The order is the one of the screens, so that two changes
 * wait for each other. A lent right cannot postpone the departure of a pupil
 * that the borrower would then keep.
 */
export async function writeDepartures(context: WriteContext) {
  const absents = context.pick('pupil', 'absent').sort((a, b) => (a.ref! < b.ref! ? -1 : 1))
  const { rights, trx } = context
  const isLent = isOnlyLent(rights, 'import.run')
  for (const { ref, values } of absents) {
    if (!values.until) continue
    await endSchooling(ref!, values.until, trx, async (_current, reopened) => {
      for (const group of isLent ? reopened : []) await refuseLastingGain(rights, group, trx)
    })
  }
}
