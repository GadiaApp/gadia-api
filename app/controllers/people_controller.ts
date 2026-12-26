import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import Person from '#models/person'
import { changePeople, readAuthor } from '#services/managed_change'
import MfaService from '#services/mfa_service'
import PeopleDirectory from '#services/people_directory'
import PersonScope from '#services/person_scope'
import PersonService, { type PersonChange } from '#services/person_service'
import { refuseOldProof } from '#services/recent_proof'
import { openStaffNumber } from '#services/staff_number'
import WardDirectory from '#services/ward_directory'
import { idValidator } from '#validators/id'
import { personChangeValidator, staffChangeValidator, searchValidator } from '#validators/people'

export default class PeopleController {
  /**
   * The number of guardians is not logged, unless the right is lent: the lender
   * then finds what was done in their name.
   */
  async index({ request, signedIn, accessed }: HttpContext) {
    const { page = 1, ...filters } = await request.validateUsing(searchValidator)
    const { rights } = signedIn
    const lentCounts = rights.of('pupil.guardians').filter(({ lentBy }) => lentBy !== null)
    if (filters.groupId) {
      const target = { kind: 'group' as const, id: filters.groupId }
      const grant = await rights.explainGroup('family_account.manage', filters.groupId)
      accessed(target, grant ? [grant, ...lentCounts] : [])
      if (!grant) throw new GroupNotFound()
    } else {
      const grants = rights.of('family_account.manage')
      accessed({ kind: 'list', id: null }, [...grants, ...lentCounts])
    }
    return new PeopleDirectory(rights).search(filters, page)
  }

  /**
   * Shows the record only to those who can change it, with each name as it is
   * written: everywhere else, the usage name replaces the last name. Says why the
   * other routes would refuse a change.
   */
  async show(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { rights } = ctx.signedIn
    return changePeople(ctx, async (trx) => {
      const scope = new PersonScope(rights, trx)
      const { grants, record } = await scope.forReading(params.id)
      const blocked = await scope.blockedOn(params.id)
      const person = await Person.query({ client: trx })
        .where('id', params.id)
        .preload('account')
        .firstOrFail()
      const wards = await new WardDirectory(rights, trx).list(person.id)
      const used = [...grants, ...record, ...wards.grants]
      ctx.accessed({ kind: 'person', id: person.id }, used)

      const [identity] = await new PeopleDirectory(rights).describe([person], trx)
      const details = {
        firstName: person.firstName,
        lastName: person.lastName,
        usageName: person.usageName,
        birthDate: person.birthDate,
        nationalNumber: person.nationalNumber,
        birthPlace: person.birthPlace,
        staffNumber: rights.can('staff.manage') ? openStaffNumber(person) : null,
        contactEmail: person.contactEmail,
        phone: person.phone,
        postalAddress: person.postalAddress,
        isContactConfidential: person.isContactConfidential,
      }
      return {
        ...identity,
        record: record.length > 0 ? details : null,
        wards: wards.children,
        blocked,
        hasSecondStep: blocked.account
          ? null
          : person.account !== null && (await new MfaService().isProtected(person.account.id, trx)),
      }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...change } = await ctx.request.validateUsing(personChangeValidator)
    await this.change(ctx, params.id, change, (scope) => scope.forRecord(params.id))
    return null
  }

  async updateStaff(ctx: HttpContext) {
    const { params, ...change } = await ctx.request.validateUsing(staffChangeValidator)
    await this.change(ctx, params.id, change, (scope) => scope.forStaffRecord(params.id))
    return null
  }

  /**
   * An address was hidden to protect someone: showing it again is grave.
   */
  private async showsHiddenContact(
    id: string,
    { isContactConfidential }: PersonChange,
    client: TransactionClientContract
  ) {
    if (isContactConfidential !== false) return false
    const person = await Person.query({ client }).where({ id }).firstOrFail()
    return person.isContactConfidential
  }

  private async change(
    ctx: HttpContext,
    id: string,
    change: PersonChange,
    check: (scope: PersonScope) => Promise<Grant[]>
  ) {
    await changePeople(ctx, async (trx) => {
      const grants = await check(new PersonScope(ctx.signedIn.rights, trx))
      if (await this.showsHiddenContact(id, change, trx)) await refuseOldProof(ctx)
      await ctx.changed(trx, { kind: 'person', id }, grants)
      await new PersonService(readAuthor(ctx), trx).update(id, change)
    })
  }
}
