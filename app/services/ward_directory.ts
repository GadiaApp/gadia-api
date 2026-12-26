import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type Grant, seesProtected } from '#contracts/rights'
import Guardianship from '#models/guardianship'
import { activeOn } from '#services/calendar'
import { byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'

/**
 * Lists the pupils whom a guardian is responsible for, as far as the reader can
 * see what each guardian may do for them.
 */
export default class WardDirectory {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  async list(guardianId: string) {
    const { rights, trx: client } = this
    const links = await activeOn(
      Guardianship.query({ client }).where({ guardianId }),
      rights.day
    ).preload('pupil')
    const pupilIds = links.map(({ pupilId }) => pupilId)
    const seen = await rights.explainEach('pupil.guardians', pupilIds, client, seesProtected)
    const grants: Grant[] = []
    const children = []
    for (const { pupil, access } of links) {
      const grant = seen.get(pupil.id)
      if (!grant) continue
      grants.push(grant)
      children.push({ ...describeName(pupil), access })
    }
    return { grants, children: children.sort(byName) }
  }
}
