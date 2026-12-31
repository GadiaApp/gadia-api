import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Measure from '#models/measure'
import NotebookEntry from '#models/notebook_entry'
import type RecordSignature from '#models/record_signature'
import { namePupils } from '#services/attendance/pupils'
import { schoolTime } from '#services/calendar'
import { groupBy } from '#services/group_by'
import { byName } from '#services/names'
import {
  describeDecision,
  describeWord,
  keepUntilErased,
  withEntryDetails,
  withMeasureDetails,
} from '#services/pupil_record/describe'
import { readPlansOf } from '#services/pupil_record/support_plans'
import type { Rights } from '#services/rights_service'
import type { Days } from '#services/schedules'

/**
 * One guardian learns that the other one has signed, without their name: it can be anybody with an
 * access to the child
 */
const describeSigned = (rows: RecordSignature[], personId: string) => ({
  isSigned: rows.length > 0,
  isSignedByMe: rows.some(({ guardianId }) => guardianId === personId),
})

/**
 * What a family and the pupil read: measures and words that are published. What was cancelled no
 * longer says why, and nothing tells that there was an incident. The adjustments of a pupil are
 * for the guardians with a full access, and for the pupil.
 */
export async function readFamilyRecord(rights: Rights, client: QueryClientContract) {
  const people = await client
    .from('people')
    .where(rights.pupils('record.follow') as any)
    .select('id')
  const ids = people.map(({ id }) => id as string)
  const followed = await rights.explainEach('record.follow', ids, client)
  const signing = await rights.explainEach('record.sign', ids, client)
  const now = DateTime.now().toJSDate()
  const measures = await keepUntilErased(withMeasureDetails(Measure.query({ client })))
    .whereIn('pupilId', ids)
    .whereNot('state', 'prepared')
    .where('shownFrom', '<=', now)
    .orderBy('givenOn', 'desc')
    .orderBy('createdAt', 'desc')
  const entries = await keepUntilErased(withEntryDetails(NotebookEntry.query({ client })))
    .whereIn('pupilId', ids)
    .where('shownFrom', '<=', now)
    .orderBy('createdAt', 'desc')
  const measuresOf = groupBy(measures, ({ pupilId }) => pupilId)
  const entriesOf = groupBy(entries, ({ pupilId }) => pupilId)
  const { day } = schoolTime()
  const names = await namePupils(ids, day, client)
  const planned = ids.filter((id) => signing.has(id) || id === rights.personId)
  const plansOf = await readPlansOf(planned, day, client)

  const children = ids.map((id) => ({
    pupil: names.get(id)!,
    canSign: signing.has(id),
    measures: measuresOf(id).map((row) => {
      const isCancelled = row.state === 'cancelled'
      return {
        ...describeDecision(row),
        reason: isCancelled ? null : row.reason,
        task: isCancelled ? null : row.task,
        ...describeSigned(row.signatures, rights.personId),
      }
    }),
    entries: entriesOf(id).map((row) => ({
      ...describeWord(row),
      ...describeSigned(row.signatures, rights.personId),
    })),
    plans: plansOf(id),
  }))
  return {
    grants: [...new Set([...rights.of('record.follow').slice(0, 1), ...followed.values()])],
    content: { children: children.sort((one, other) => byName(one.pupil, other.pupil)) },
  }
}

/**
 * The detentions that a family finds on the timetable of the pupil, once it can read them. The
 * reason stays in the notebook.
 */
export async function readShownDetentions(pupilId: string, { from, to }: Days) {
  const rows = await keepUntilErased(Measure.query())
    .where({ pupilId, type: 'detention' })
    .whereIn('state', ['given', 'done', 'missed'])
    .where('shownFrom', '<=', DateTime.now().toJSDate())
    .whereBetween('startsOn', [from, to])
    .whereNotNull('startMinute')
    .preload('room')
    .orderBy('startsOn')
    .orderBy('startMinute')
  return rows.map(({ id, startsOn, startMinute, endMinute, room, task }) => ({
    ...{ id, date: startsOn!, startMinute: startMinute!, endMinute: endMinute!, task },
    room: room ? { id: room.id, name: room.name } : null,
  }))
}

export type ShownDetention = Awaited<ReturnType<typeof readShownDetentions>>[number]
