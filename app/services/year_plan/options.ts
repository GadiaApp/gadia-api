import { randomUUID } from 'node:crypto'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import PupilOption from '#models/pupil_option'
import type SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import { bulkInsert } from '#services/bulk_insert'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { lockOwnPupils } from '#services/year_plan/own_pupils'
import { findFormerYear } from '#services/year_preparation'

interface OptionChange {
  pupilIds: string[]
  added: string[]
  removed: string[]
}

/**
 * A subject that more pupils of a level follow is for everybody: the few others arrived late, or
 * are exempted
 */
const MOST_OF_A_LEVEL = 0.95

/**
 * What each pupil follows while others of the same level do not. A part counts as its whole. What
 * is chosen as an elective in one of the two years, or offered as one by the school, is left out.
 */
const FORMER_OPTIONS = `
  with present as (
    select e.pupil_id, e.group_id, g.kind, g.level_id
    from enrolments e join groups g on g.id = e.group_id
    where g.school_year_id = :former
      and e.starts_on <= :day and (e.ends_on is null or e.ends_on >= :day)
  ), pupils as (
    select distinct pupil_id, level_id from present where kind = 'class'
  ), followed as (
    select distinct pupils.pupil_id, pupils.level_id, coalesce(s.whole_id, s.id) as subject_id
    from pupils
    join present on present.pupil_id = pupils.pupil_id
    join course_groups cg on cg.group_id = present.group_id
    join courses c on c.id = cg.course_id
    join subjects s on s.id = c.subject_id and s.is_active and not s.is_generic
  ), sizes as (
    select level_id, count(*) as size from pupils group by level_id
  ), optional as (
    select f.level_id, f.subject_id
    from followed f join sizes on sizes.level_id is not distinct from f.level_id
    group by f.level_id, f.subject_id, sizes.size
    having count(*) < sizes.size * cast(:most as float)
  )
  select f.pupil_id, f.subject_id
  from followed f
  join optional o on o.subject_id = f.subject_id and o.level_id is not distinct from f.level_id
  where f.subject_id not in (
    select cs.subject_id
    from pupil_choice_subjects cs join pupil_choices pc on pc.id = cs.pupil_choice_id
    where pc.school_year_id in (:former, :year)
    union
    select eo.subject_id
    from elective_offers eo join elective_settings es on es.id = eo.elective_setting_id
    where es.school_year_id in (:former, :year)
    union
    select id from subjects where is_elective
  )`

async function readFormerOptions(year: SchoolYear, day: string, client: QueryClientContract) {
  const former = await findFormerYear(year, day)
  const options = new Map<string, string[]>()
  if (!former) return options
  const { rows } = await client.rawQuery(FORMER_OPTIONS, {
    ...{ former: former.id, day: former.day },
    ...{ year: year.id, most: MOST_OF_A_LEVEL },
  })
  for (const { pupil_id: id, subject_id: subjectId } of rows)
    options.set(id, [...(options.get(id) ?? []), subjectId])
  return options
}

/**
 * Options and languages of every pupil for a year: those that somebody chose, or else those of
 * the former year.
 */
export async function readOptions(
  year: SchoolYear,
  day: string,
  client: QueryClientContract = db.connection()
) {
  const options = await readFormerOptions(year, day, client)
  const chosen = await PupilOption.query({ client })
    .where('schoolYearId', year.id)
    .preload('subjects')
  for (const { pupilId, subjects } of chosen)
    options.set(
      pupilId,
      subjects.map(({ id }) => id)
    )
  return options
}

/**
 * Adds and removes some options of several pupils, and leaves their other ones.
 */
export async function changeOptions(
  yearId: string,
  { pupilIds, added, removed }: OptionChange,
  rights: Rights,
  trx: TransactionClientContract,
  log: (target: Target, grants: Grant[]) => Promise<void>
) {
  const year = await lockOpenYear(yearId, trx)
  const subjects = await Subject.query({ client: trx }).whereIn('id', added)
  if (subjects.length < added.length) throw new ReferenceNotFound()
  const grants = await lockOwnPupils(pupilIds, rights, trx)

  const known = await readOptions(year, rights.day, trx)
  const gone = new Set(removed)
  await PupilOption.query({ client: trx })
    .where('schoolYearId', year.id)
    .whereIn('pupilId', pupilIds)
    .delete()
  const rows = pupilIds.map((pupilId) => ({ id: randomUUID(), schoolYearId: year.id, pupilId }))
  await bulkInsert(PupilOption, rows, trx)
  const links = rows.flatMap(({ id, pupilId }) => {
    const kept = (known.get(pupilId) ?? []).filter((subjectId) => !gone.has(subjectId))
    return [...new Set([...kept, ...added])].map((subjectId) => ({
      pupil_option_id: id,
      subject_id: subjectId,
    }))
  })
  if (links.length > 0) await trx.table('pupil_option_subjects').multiInsert(links)
  for (const [id, grant] of grants) await log({ kind: 'pupil', id }, [grant])
}
