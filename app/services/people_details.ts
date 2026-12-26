import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { StaffRoleName } from '#models/staff_role'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import StaffRole from '#models/staff_role'
import Teaching from '#models/teaching'
import { activeOn } from '#services/calendar'
import { groupBy } from '#services/group_by'
import { byLabel } from '#services/names'
import type { Rights } from '#services/rights_service'

export interface PersonDetails {
  classes: string[]
  functions: { role: StaffRoleName; levels: string[] }[]
  subjects: string[]

  /**
   * How many people are responsible for a pupil, or null for those who cannot
   * read who they are
   */
  guardians: number | null

  /**
   * How many of the pupils that the reader follows a guardian is responsible
   * for, or null in the same way
   */
  children: number | null
}

const sorted = (names: string[]) =>
  [...new Set(names)]
    .map((name) => ({ name }))
    .sort(byLabel)
    .map(({ name }) => name)

function countBy(ids: string[]) {
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  return (id: string) => counts.get(id) ?? 0
}

/**
 * Tells what people do at the school today, for a list: one query for each kind
 * of link, however many people there are.
 */
export default class PeopleDetails {
  constructor(private rights: Rights) {}

  async of(people: string[]): Promise<(id: string) => PersonDetails> {
    const [enrolments, roles, teachings, links] = await Promise.all([
      this.inYear(Enrolment.query().where({ kind: 'class' }).whereIn('pupilId', people), 'group')
        .where(this.rights.pupils('family_account.manage', 'pupil_id'))
        .preload('group'),
      activeOn(StaffRole.query().whereIn('personId', people), this.rights.day).preload('levels'),
      this.inYear(Teaching.query().whereIn('teacherId', people), 'course').preload(
        'course',
        (course) => course.preload('subject')
      ),
      this.linksOf(people),
    ])
    const enrolmentsOf = groupBy(enrolments, ({ pupilId }) => pupilId)
    const rolesOf = groupBy(roles, ({ personId }) => personId)
    const teachingsOf = groupBy(teachings, ({ teacherId }) => teacherId)
    return (id) => ({
      classes: sorted(enrolmentsOf(id).map(({ group }) => group.name)),
      functions: rolesOf(id).map(({ role, levels }) => ({
        role,
        levels: sorted(levels.map(({ name }) => name)),
      })),
      subjects: sorted(teachingsOf(id).map(({ course }) => course.subject.name)),
      guardians: links && links.guardians(id),
      children: links && links.children(id),
    })
  }

  /**
   * A link without a last day stops with the school year of its group or course
   */
  private inYear<Query extends ModelQueryBuilderContract<any, any>>(
    query: Query,
    owner: 'group' | 'course'
  ) {
    const { day } = this.rights
    return activeOn(query, day).whereHas(owner, (within: any) =>
      within.whereHas('schoolYear', (year: any) =>
        year.where('startsOn', '<=', day).where('endsOn', '>=', day)
      )
    )
  }

  private async linksOf(people: string[]) {
    if (!this.rights.can('pupil.guardians')) return null
    const links = await activeOn(Guardianship.query(), this.rights.day)
      .whereNot('access', 'none')
      .where(this.rights.pupils('pupil.guardians', 'pupil_id'))
      .where((either) => either.whereIn('pupilId', people).orWhereIn('guardianId', people))
    return {
      guardians: countBy(links.map(({ pupilId }) => pupilId)),
      children: countBy(links.map(({ guardianId }) => guardianId)),
    }
  }
}
