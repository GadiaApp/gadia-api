import { StructureNotFound } from '#exceptions/structure_exceptions'
import Enrolment from '#models/enrolment'
import type Person from '#models/person'
import SchoolYear from '#models/school_year'
import { activeOn, dayWithin } from '#services/calendar'
import { byName, describeName } from '#services/names'
import type { Action } from '#contracts/rights'
import type { Rights } from '#services/rights_service'
import { findFormerYear, withoutDeparture } from '#services/year_preparation'

const describeClass = (link?: Enrolment) =>
  link ? { id: link.groupId, name: link.group.name, levelId: link.group.levelId } : null

const describeRow = (pupil: Person, former?: Enrolment, next?: Enrolment) => ({
  ...describeName(pupil),
  formerClass: describeClass(former),
  nextClass: describeClass(next),
})

/**
 * Tells where the pupils of the former year go in the next one: "nextClass" is
 * null as long as they have no place. Those who arrive have no "formerClass".
 */
export async function readPlacements(
  yearId: string,
  rights: Rights,
  action: Action = 'pupil.enrol'
) {
  const year = await SchoolYear.find(yearId)
  if (!year) throw new StructureNotFound()

  const classesOf = (schoolYearId: string, day: string) =>
    activeOn(Enrolment.query().where('kind', 'class'), day)
      .whereHas('group', (group) => group.where({ schoolYearId }))
      .where(rights.pupils(action, 'pupil_id'))
      .preload('group')
      .preload('pupil')
  const former = await findFormerYear(year, rights.day)
  const here: Enrolment[] = former
    ? await withoutDeparture(classesOf(former.id, former.day), 'pupil_id')
    : []
  const there: Enrolment[] = await classesOf(yearId, dayWithin(year, rights.day))

  const next = new Map(there.map((link) => [link.pupilId, link]))
  const known = new Set(here.map(({ pupilId }) => pupilId))
  const leaving = here.map((link) => describeRow(link.pupil, link, next.get(link.pupilId)))
  const arriving = there
    .filter(({ pupilId }) => !known.has(pupilId))
    .map((link) => describeRow(link.pupil, undefined, link))
  return [...leaving, ...arriving].sort(byName)
}
