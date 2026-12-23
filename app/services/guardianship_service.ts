import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { OverlappingLink, SelfGuardian } from '#exceptions/people_exceptions'
import Guardianship, { type GuardianAccess } from '#models/guardianship'
import { activeOn, dayBefore } from '#services/calendar'
import { changeLinks } from '#services/link_transaction'

interface AccessChange {
  pupilId: string
  guardianId: string
  access: GuardianAccess
  from: string
}

export default class GuardianshipService {
  /**
   * Changes what a guardian can do from a day on. The former period stays, so
   * that the school can tell who had access at any time. The change is refused
   * when a later period is planned: it would silently undo this one.
   */
  async setAccess(input: AccessChange, trx?: TransactionClientContract) {
    const { pupilId, guardianId, access, from } = input
    if (pupilId === guardianId) throw new SelfGuardian()

    return changeLinks(
      pupilId,
      async (client) => {
        const periods = () => Guardianship.query({ client }).where({ pupilId, guardianId })
        const planned = await periods().where('startsOn', '>', from).first()
        if (planned) throw new OverlappingLink()

        const current = await activeOn(periods(), from).first()
        if (current?.access === access) return current
        if (current?.startsOn === from) return current.merge({ access }).save()

        const endsOn = current?.endsOn ?? null
        await current?.merge({ endsOn: dayBefore(from) }).save()
        return Guardianship.create(
          { pupilId, guardianId, access, startsOn: from, endsOn },
          { client }
        )
      },
      trx
    )
  }
}
