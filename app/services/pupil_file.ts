import type { Grant } from '#contracts/rights'
import Enrolment from '#models/enrolment'
import Departure from '#models/departure'
import Person from '#models/person'
import { activeOn } from '#services/calendar'
import { byLabel, describeName } from '#services/names'
import PupilRecords from '#services/pupil_records'
import type { Rights } from '#services/rights_service'

const isSchool = ({ scope }: Grant) => scope.kind === 'school'

/**
 * Reads what a person can see about a pupil, and nothing more.
 */
export default class PupilFile {
  constructor(
    private rights: Rights,
    private records = new PupilRecords(rights)
  ) {}

  /**
   * Returns no file for a pupil out of reach, as for one who does not exist. The
   * grants are the rights that allowed each part, for the log.
   */
  async read(pupilId: string) {
    const identity = await this.rights.explain('pupil.identity', pupilId)
    if (!identity) return { file: null, grants: [] }

    const enrol = await this.rights.explain('pupil.enrol', pupilId)
    const pupil = await Person.findOrFail(pupilId)
    const own = await this.records.recordsOf([pupil])
    const record = own.grants.get(pupilId)
    const family = await this.records.guardiansOf([pupilId])
    const file = {
      ...describeName(pupil),
      groups: await this.listGroups(pupilId),
      history: record && isSchool(record) ? await this.listHistory(pupilId) : null,
      departure: enrol && isSchool(enrol) ? await this.lastDayOf(pupilId) : null,
      record: own.records.get(pupilId) ?? null,
      guardians: family.guardians.get(pupilId) ?? null,
    }
    const used = [...own.grants.values(), ...family.grants.values()]
    return { file, grants: [identity, ...used, ...(enrol ? [enrol] : [])] }
  }

  /**
   * For those who choose the classes: the last day of a pupil who leaves the
   * school, or has left it
   */
  private async lastDayOf(pupilId: string) {
    const departure = await Departure.findBy({ pupilId })
    return departure && departure.lastDay
  }

  /**
   * For the school life and the management: every class and group of a pupil,
   * former and planned ones included. The last one comes first.
   */
  private async listHistory(pupilId: string) {
    const links = await Enrolment.query()
      .where({ pupilId })
      .preload('group', (group) => group.preload('schoolYear'))
      .orderBy('startsOn', 'desc')
      .orderBy('kind')
    return links.map(({ id, group: { kind, name, schoolYear }, startsOn, endsOn }) => ({
      id,
      kind,
      name,
      startsOn,
      endsOn: endsOn ?? schoolYear.endsOn,
    }))
  }

  private async listGroups(pupilId: string) {
    const { day } = this.rights
    const links = await activeOn(Enrolment.query().where({ pupilId }), day)
      .whereHas('group', (group) =>
        group.whereHas('schoolYear', (year) =>
          year.where('startsOn', '<=', day).where('endsOn', '>=', day)
        )
      )
      .preload('group')
    return links.map(({ group: { id, kind, name } }) => ({ id, kind, name })).sort(byLabel)
  }
}
