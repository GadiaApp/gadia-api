import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { changePeople, readAuthor } from '#services/managed_change'
import PersonScope from '#services/person_scope'
import PersonService from '#services/person_service'
import { listAlerts, listStaff } from '#services/staff_directory'
import StaffRoleService from '#services/staff_role_service'
import { endOfRoleValidator, newRoleValidator } from '#validators/staff'

function rolesFor(ctx: HttpContext, trx: TransactionClientContract) {
  const { session, rights } = ctx.signedIn
  return new StaffRoleService(readAuthor(ctx), session.id, rights.day, trx)
}

export default class StaffController {
  async index({ signedIn: { rights }, accessed }: HttpContext) {
    accessed({ kind: 'list', id: null }, rights.of('staff.manage'))
    return listStaff(rights.day)
  }

  async give(ctx: HttpContext) {
    const input = await ctx.request.validateUsing(newRoleValidator)
    const { role, levelIds = [], from, until = null } = input
    return changePeople(ctx, async (trx) => {
      const personId = await new PersonService(readAuthor(ctx), trx).findOrCreate(input)
      const grants = await new PersonScope(ctx.signedIn.rights, trx).forRoles(personId)
      const given = await rolesFor(ctx, trx).give({ personId, role, levelIds, from, until })
      await ctx.changed(trx, { kind: 'person', id: personId }, grants)
      return { id: given.id, personId }
    })
  }

  async end(ctx: HttpContext) {
    const { params, on = null } = await ctx.request.validateUsing(endOfRoleValidator)
    await changePeople(ctx, async (trx) => {
      const { personId } = await rolesFor(ctx, trx).end(params.id, on)
      const grants = await new PersonScope(ctx.signedIn.rights, trx).forRoles(personId)
      await ctx.changed(trx, { kind: 'person', id: personId }, grants)
    })
    return null
  }

  async alerts({ signedIn, accessed }: HttpContext) {
    accessed({ kind: 'alerts', id: null }, signedIn.rights.of('log.read'))
    return listAlerts()
  }
}
