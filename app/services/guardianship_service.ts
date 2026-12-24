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
   * that the school can tell who had access at any time.
   *
   * Removing the access has no end, and cancels the periods planned later. Any
   * other change is refused when such a period would silently undo it.
   */
  async setAccess(input: AccessChange, trx?: TransactionClientContract) {
    const { pupilId, guardianId, access, from } = input
    if (pupilId === guardianId) throw new SelfGuardian()

    return changeLinks(
      pupilId,
      async (client) => {
        const periods = () => Guardianship.query({ client }).where({ pupilId, guardianId })
        const later = await periods().where('startsOn', '>', from)
        const isRemoval = access === 'none'
        if (later.length > 0 && !isRemoval) throw new OverlappingLink()
        for (const period of later) await period.delete()

        const current = await activeOn(periods(), from).first()
        const endsOn = isRemoval ? null : (current?.endsOn ?? null)
        if (current && (current.access === access || current.startsOn === from)) {
          return current.merge({ access, endsOn }).save()
        }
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
