import type { HttpContext } from '@adonisjs/core/http'
import type { Grant } from '#contracts/rights'
import Person from '#models/person'
import { changePeople, readAuthor } from '#services/managed_change'
import PeopleDirectory from '#services/people_directory'
import PersonScope from '#services/person_scope'
import PersonService, { type PersonChange } from '#services/person_service'
import { idValidator } from '#validators/id'
import { personChangeValidator, searchValidator } from '#validators/people'

export default class PeopleController {
  async index({ request, signedIn, accessed }: HttpContext) {
    const { search = '', page = 1 } = await request.validateUsing(searchValidator)
    accessed({ kind: 'list', id: null }, signedIn.rights.of('family_account.manage'))
    return new PeopleDirectory(signedIn.rights).search(search, page)
  }

  /**
   * Shows the contact details only to those who can change them.
   */
  async show(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { rights } = ctx.signedIn
    return changePeople(ctx, async (trx) => {
      const { grants, record } = await new PersonScope(rights, trx).forReading(params.id)
      const person = await Person.query({ client: trx })
        .where('id', params.id)
        .preload('account')
        .firstOrFail()
      ctx.accessed({ kind: 'person', id: person.id }, [...grants, ...record])

      const [identity] = await new PeopleDirectory(rights).describe([person], trx)
      const { birthDate, contactEmail, phone, postalAddress, isContactConfidential } = person
      const details = { birthDate, contactEmail, phone, postalAddress, isContactConfidential }
      return { ...identity, record: record.length > 0 ? details : null }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...change } = await ctx.request.validateUsing(personChangeValidator)
    await this.change(ctx, params.id, change, (scope) => scope.forRecord(params.id))
    return null
  }

  async updateStaff(ctx: HttpContext) {
    const { params, ...change } = await ctx.request.validateUsing(personChangeValidator)
    await this.change(ctx, params.id, change, (scope) => scope.forStaffRecord(params.id))
    return null
  }

  private async change(
    ctx: HttpContext,
    id: string,
    change: PersonChange,
    check: (scope: PersonScope) => Promise<Grant[]>
  ) {
    await changePeople(ctx, async (trx) => {
      const grants = await check(new PersonScope(ctx.signedIn.rights, trx))
      await ctx.changed(trx, { kind: 'person', id }, grants)
      await new PersonService(readAuthor(ctx), trx).update(id, change)
    })
  }
}
