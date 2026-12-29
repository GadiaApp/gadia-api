import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ChangedMeanwhile, OutOfYear, StructureNotFound } from '#exceptions/structure_exceptions'
import { HoursUsed, LessonsOffGrid, LessonsTooFine } from '#exceptions/timetable_exceptions'
import DaySlot from '#models/day_slot'
import Lesson from '#models/lesson'
import SchoolYear, { type InsideStarts } from '#models/school_year'
import WeekKind, { type WeekLetter } from '#models/week_kind'
import { bulkInsert } from '#services/bulk_insert'
import DayGrid from '#services/day_grid'
import { cutHours, joinSteps, type LessonHour, type StepsPerHour } from '#services/lesson_hours'
import { unplace } from '#services/lesson_place'
import { syncOccurrences } from '#services/occurrences/sync'
import { lockOpenYear } from '#services/school_calendar'
import { listWeeks } from '#services/year_weeks'

async function findYear(id: string) {
  const year = await SchoolYear.query().where({ id }).preload('closures').first()
  if (!year) throw new StructureNotFound()
  return year
}

/**
 * Reads the hours of lesson of a year, and the steps that they are cut in. No hour is an exception
 * when the lessons always start inside.
 */
export async function readSlots(yearId: string) {
  const { slotsVersion, stepsPerHour, insideStarts } = await findYear(yearId)
  const rows = await DaySlot.query().where('schoolYearId', yearId)
  const { slots } = new DayGrid(rows)
  return {
    version: slotsVersion,
    stepsPerHour: stepsPerHour as StepsPerHour,
    insideStarts,
    slots: joinSteps(slots).map((hour) => ({
      ...hour,
      canStartInside: hour.canStartInside && insideStarts !== 'always',
    })),
    steps: slots.map((step) => ({
      weekday: step.weekday,
      startMinute: step.startMinute,
      endMinute: step.endMinute,
      countedMinutes: step.countedMinutes,
      hasBreakAfter: step.hasBreakAfter,
      hasRecessAfter: step.hasRecessAfter ?? false,
      continuesHour: step.continuesHour ?? false,
      starts: step.starts ?? 'all',
    })),
  }
}

/**
 * Lists the weeks of a year with the letters that the school has saved.
 */
export async function readWeeks(yearId: string) {
  const year = await findYear(yearId)
  const { slots } = await readSlots(yearId)
  const kinds = await WeekKind.query().where('schoolYearId', yearId)
  const weekdays = slots.map(({ weekday }) => weekday)
  const letters = new Map(kinds.map(({ monday, kind }) => [monday, kind]))
  return {
    version: year.weeksVersion,
    weeks: listWeeks(year, year.closures, weekdays, letters),
  }
}

/**
 * Gives every lesson of a year its length in the new steps: all the timetables share the same
 * hours. A lesson of an hour and a half has no length in whole hours.
 */
async function convertLengths(
  schoolYearId: string,
  { from, to, canBuild }: { from: number; to: number; canBuild: boolean },
  trx: TransactionClientContract
) {
  if (from === to) return
  const lessons = () => trx.from('lessons').where('school_year_id', schoolYearId)
  const known = await lessons().first()
  if (known && !canBuild) throw new HoursUsed()
  const [{ total }] = await lessons()
    .whereRaw('(slot_count * ?) % ? <> 0', [to, from])
    .count('* as total')
  if (Number(total) > 0) throw new LessonsTooFine(Number(total))
  await lessons().update({
    slot_count: trx.raw('slot_count * ? / ?', [to, from]),
    version: trx.raw('version + 1'),
  })
}

/**
 * Replaces the hours of a year. The lessons of the drafts that no longer fit are
 * counted, and only leave their place when a person who builds the timetables
 * accepts it. Returns how many did, and in which timetables.
 */
export async function saveSlots(
  yearId: string,
  {
    version,
    slots,
    stepsPerHour,
    insideStarts,
    acceptsUnplaced,
    canBuild,
  }: {
    version: number
    slots: LessonHour[]
    stepsPerHour: StepsPerHour
    insideStarts: InsideStarts
    acceptsUnplaced: boolean
    canBuild: boolean
  },
  trx: TransactionClientContract
) {
  const year = await lockOpenYear(yearId, trx)
  if (year.slotsVersion !== version) throw new ChangedMeanwhile()
  new DayGrid(slots).check()
  const grid = new DayGrid(cutHours(slots, stepsPerHour, insideStarts))
  grid.check()
  await convertLengths(yearId, { from: year.stepsPerHour, to: stepsPerHour, canBuild }, trx)

  const placed = await Lesson.query({ client: trx })
    .where('schoolYearId', yearId)
    .whereNotNull('weekday')
    .whereHas('timetable', (timetable) => timetable.where('state', 'draft'))
  const lost = placed.filter(({ weekday, startMinute, endMinute, slotCount }) => {
    const place = { weekday: weekday!, startMinute: startMinute!, endMinute: endMinute! }
    return !grid.holds(place, slotCount)
  })
  if (lost.length > 0 && !canBuild) throw new HoursUsed()
  if (lost.length > 0 && !acceptsUnplaced) throw new LessonsOffGrid(lost.length)
  await unplace(
    lost.map(({ id }) => id),
    trx
  )

  await DaySlot.query({ client: trx }).where('schoolYearId', yearId).delete()
  const rows = grid.slots.map((slot) => ({ id: randomUUID(), schoolYearId: yearId, ...slot }))
  await bulkInsert(DaySlot, rows, trx)
  await year.merge({ slotsVersion: version + 1, stepsPerHour, insideStarts }).save()
  return {
    unplaced: lost.length,
    timetableIds: [...new Set(lost.map(({ timetableId }) => timetableId))],
  }
}

/**
 * Replaces the letters of the weeks. A week that is left out has none.
 */
export async function saveWeeks(
  yearId: string,
  { version, weeks }: { version: number; weeks: { monday: string; kind: WeekLetter }[] },
  trx: TransactionClientContract
) {
  const year = await lockOpenYear(yearId, trx)
  if (year.weeksVersion !== version) throw new ChangedMeanwhile()
  const mondays = new Set(listWeeks(year, [], []).map(({ monday }) => monday))
  if (weeks.some(({ monday }) => !mondays.has(monday))) throw new OutOfYear()

  await WeekKind.query({ client: trx }).where('schoolYearId', yearId).delete()
  const rows = weeks.map((week) => ({ id: randomUUID(), schoolYearId: yearId, ...week }))
  await bulkInsert(WeekKind, rows, trx)
  await year.merge({ weeksVersion: version + 1 }).save()
  await syncOccurrences(yearId, trx)
}
