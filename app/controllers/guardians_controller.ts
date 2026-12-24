import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { LinkNotFound, OverlappingLink } from '#exceptions/people_exceptions'
import Guardianship, { type GuardianAccess } from '#models/guardianship'
import { activeOn, refusePast } from '#services/calendar'
import GuardianshipService from '#services/guardianship_service'
import { changePeople, readAuthor } from '#services/managed_change'
import PersonScope from '#services/person_scope'
import PersonService from '#services/person_service'
import SecurityLog from '#services/security_log'
import { guardianAccessValidator, newGuardianValidator } from '#validators/guardians'

interface Change {
  pupilId: string
  guardianId: string
  access: GuardianAccess
  from: string
}

export default class GuardiansController {
  async add(ctx: HttpContext) {
    const input = await ctx.request.validateUsing(newGuardianValidator)
    const { params, access, from } = input
    const { rights } = ctx.signedIn
    refusePast(from, rights.day)
    return changePeople(ctx, async (trx) => {
      const scope = new PersonScope(rights, trx)
      const grants = await scope.forNewGuardian(params.id, input.personId)
      const guardianId = await new PersonService(readAuthor(ctx), trx).findOrCreate(input)
      const change = { pupilId: params.id, guardianId, access, from }
      if (await this.isLinked(change, trx)) throw new OverlappingLink()

      await ctx.changed(trx, { kind: 'pupil', id: params.id }, grants)
      await this.write(ctx, change, trx)
      return { id: guardianId }
    })
  }

  async changeAccess(ctx: HttpContext) {
    const { params, access, from } = await ctx.request.validateUsing(guardianAccessValidator)
    const { rights } = ctx.signedIn
    refusePast(from, rights.day)
    await changePeople(ctx, async (trx) => {
      const change = { pupilId: params.id, guardianId: params.guardianId, access, from }
      const grants = await new PersonScope(rights, trx).forGuardian(params.id, params.guardianId)
      if (!(await this.isLinked(change, trx))) throw new LinkNotFound()

      await ctx.changed(trx, { kind: 'pupil', id: params.id }, grants)
      await this.write(ctx, change, trx)
    })
    return null
  }

  /**
   * True for a guardian on this day or later, even one without any access.
   */
  private async isLinked({ pupilId, guardianId, from }: Change, client: TransactionClientContract) {
    const links = () => Guardianship.query({ client }).where({ pupilId, guardianId })
    const current = await activeOn(links(), from).first()
    return current !== null || (await links().where('startsOn', '>', from).first()) !== null
  }

  private async write(ctx: HttpContext, change: Change, trx: TransactionClientContract) {
    await new GuardianshipService().setAccess(change, trx)
    const entry = { personId: change.guardianId, detail: change.access, ...readAuthor(ctx) }
    await new SecurityLog().record({ kind: 'guardian_access_changed', ...entry }, trx)
  }
}
