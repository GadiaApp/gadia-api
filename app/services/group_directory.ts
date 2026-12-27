import db from '@adonisjs/lucid/services/db'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { activeOn, dayWithin } from '#services/calendar'
import { listCourses } from '#services/course_directory'
import { byLabel, byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { stateOf } from '#services/school_calendar'
import { findFormerYear, keepToPlace } from '#services/year_preparation'

const COUNTS = `
  select g.id,
    (select count(*)::int from course_groups c where c.group_id = g.id) as courses,
    (select count(*)::int from course_groups c where c.group_id = g.id and not exists (
      select from teachings t where t.course_id = c.course_id and t.starts_on <= :day
        and (t.ends_on is null or t.ends_on >= :day))) as missing
  from groups g where g.id = any(:ids)
`

interface Counts {
  id: string
  courses: number
  missing: number
}

const describeGroup = ({ id, kind, name }: Group) => ({ id, kind, name })
const describeLevel = ({ level }: Group) => level && { id: level.id, name: level.name }
const describeHeads = ({ headTeachers }: Group) =>
  headTeachers.map(({ teacher }) => describeName(teacher)).sort(byName)

async function findYear(id: string) {
  const year = await SchoolYear.find(id)
  if (!year) throw new StructureNotFound()
  return year
}

/**
 * Describes the classes and groups of a year. A year that is over is shown on
 * its last day, and a year to come on its first one.
 */
export default class GroupDirectory {
  constructor(private rights: Rights) {}

  async list(yearId: string) {
    const year = await findYear(yearId)
    const day = dayWithin(year, this.rights.day)
    const groups = await Group.query()
      .where({ schoolYearId: yearId })
      .where(this.rights.groups('pupil.identity', true))
      .preload('level')
      .preload('headTeachers', (link) => activeOn(link, day).preload('teacher'))
    const { rows } = await db.rawQuery(COUNTS, { day, ids: groups.map(({ id }) => id) } as any)
    const counts = new Map((rows as Counts[]).map((row) => [row.id, row]))
    const pupils = await this.countPupils([...counts.keys()], day)
    const described = groups
      .map((group) => {
        const { courses, missing } = counts.get(group.id)!
        return {
          ...describeGroup(group),
          level: describeLevel(group),
          pupils: pupils.get(group.id) ?? 0,
          headTeachers: describeHeads(group),
          courses,
          coursesWithoutTeacher: missing,
        }
      })
      .sort((a, b) => a.kind.localeCompare(b.kind) || byLabel(a, b))
    const classes = described.filter(({ kind }) => kind === 'class')
    return { pupils: classes.reduce((sum, row) => sum + row.pupils, 0), groups: described }
  }

  /**
   * Only counts the pupils that the person can see: the difference would tell
   * how many others there are.
   */
  private async countPupils(groupIds: string[], day: string) {
    const rows = await activeOn(Enrolment.query().whereIn('groupId', groupIds), day)
      .where(this.rights.pupils('pupil.identity', 'pupil_id'))
      .groupBy('group_id')
      .select('group_id')
      .countDistinct('pupil_id as total')
    return new Map(rows.map(({ groupId, $extras }) => [groupId, Number($extras.total)]))
  }

  /**
   * Reads a class or group that the person can see: the caller has checked it.
   */
  async read(id: string) {
    const group = await Group.query().where({ id }).preload('schoolYear').firstOrFail()
    const { schoolYear: year } = group
    const day = dayWithin(year, this.rights.day)
    await group.load((loader) => {
      loader.load('level').load('headTeachers', (link) => activeOn(link, day).preload('teacher'))
    })
    return {
      ...describeGroup(group),
      isHiddenOnDisplays: group.isHiddenOnDisplays,
      plannedSize: group.plannedSize,
      level: describeLevel(group),
      year: { id: year.id, name: year.name, state: stateOf(year) },
      headTeachers: describeHeads(group),
      pupils: await this.pupilsOf(group, day),
      courses: await listCourses(
        Course.query().whereHas('groups', (link) => link.where('groups.id', id))
      ),
    }
  }

  private async pupilsOf({ id, schoolYearId, schoolYear }: Group, day: string) {
    const links = await activeOn(Enrolment.query().where({ groupId: id }), day)
      .where(this.rights.pupils('pupil.identity', 'pupil_id'))
      .preload('pupil')
    const others = await activeOn(Enrolment.query(), day)
      .whereIn(
        'pupilId',
        links.map(({ pupilId }) => pupilId)
      )
      .whereNot('groupId', id)
      .whereHas('group', (group) => group.where({ schoolYearId }))
      .preload('group')
    return links
      .map(({ pupilId, pupil, startsOn, endsOn }) => ({
        ...describeName(pupil),
        others: others
          .filter((link) => link.pupilId === pupilId)
          .map(({ group }) => describeGroup(group))
          .sort(byLabel),
        arrivedOn: startsOn > schoolYear.startsOn ? startsOn : null,
        leavesOn: endsOn && endsOn < schoolYear.endsOn ? endsOn : null,
      }))
      .sort(byName)
  }

  /**
   * Lists the pupils who follow a group without being in a class. For a year to
   * come, also those of the year before who have no class yet: "formerClass" is
   * then their present one.
   */
  async unplaced(yearId: string) {
    const year = await findYear(yearId)
    const day = dayWithin(year, this.rights.day)
    const isToCome = stateOf(year, this.rights.day) === 'upcoming'
    const former = isToCome ? await findFormerYear(year, this.rights.day) : null
    const inYear = (link: any) =>
      activeOn(link, day).whereHas('group', (group: any) => group.where('school_year_id', yearId))
    const pupils = await Person.query()
      .where(this.rights.pupils('pupil.enrol'))
      .where((either) => {
        either.where((here) =>
          here
            .whereHas('enrolments', inYear)
            .whereDoesntHave('enrolments', (link) => inYear(link).where('kind', 'class'))
        )
        if (former) either.orWhere((there) => keepToPlace(there, yearId, former))
      })
      .preload('enrolments', (link) => inYear(link).preload('group'))
    const formerClasses = former ? await this.classesOf(pupils, former) : new Map<string, string>()
    const ids = pupils.map(({ id }) => id)
    const readable = await Person.query()
      .whereIn('id', ids)
      .where(this.rights.pupils('pupil.record'))
    const known = new Set(readable.map(({ id }) => id))
    return {
      pupils: pupils
        .map((pupil) => ({
          ...describeName(pupil),
          birthDate: known.has(pupil.id) ? pupil.birthDate : null,
          formerClass: formerClasses.get(pupil.id) ?? null,
          groups: pupil.enrolments.map(({ group }) => group.name).sort(),
        }))
        .sort(byName),
      grants: [
        ...this.rights.of('pupil.enrol'),
        ...(await this.rights.explainAll('pupil.record', [...known])),
      ],
    }
  }

  private async classesOf(pupils: Person[], former: { id: string; day: string }) {
    const pupilIds = pupils.map(({ id }) => id)
    const links = await activeOn(Enrolment.query().whereIn('pupilId', pupilIds), former.day)
      .where('kind', 'class')
      .whereHas('group', (group) => group.where('schoolYearId', former.id))
      .preload('group')
    return new Map(links.map(({ pupilId, group }) => [pupilId, group.name]))
  }
}
