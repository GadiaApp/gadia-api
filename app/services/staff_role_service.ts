import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { LevelsRefused } from '#exceptions/management_exceptions'
import { InvalidLinkDates, LinkNotFound } from '#exceptions/people_exceptions'
import Level from '#models/level'
import Person from '#models/person'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import ActivationService from '#services/activation_service'
import { dayBefore, refusePast } from '#services/calendar'
import { keepAnAdmin } from '#services/last_admin'
import { changeLinks } from '#services/link_transaction'
import { warnManagement } from '#services/notices'
import { workersAmong } from '#services/role_service'
import SecurityLog from '#services/security_log'
import { closeSessions, forgetPassword } from '#services/worker_account'

interface NewRole {
  personId: string
  role: StaffRoleName
  levelIds: string[]
  from: string
  until: string | null
}

/**
 * Gives and ends the roles of the staff.
 */
export default class StaffRoleService {
  constructor(
    private author: Author,
    private sessionId: string | null,
    private day: string,
    private trx: TransactionClientContract
  ) {}

  /**
   * Whoever managed the account of a family may hold its code, or even have
   * chosen its password. Someone who starts to work at the school needs a new
   * code, that only an administrator can give.
   */
  async give({ personId, role, levelIds, from, until }: NewRole): Promise<StaffRole> {
    refusePast(from, this.day)
    if (until && until < from) throw new InvalidLinkDates()
    if (levelIds.length > 0 && role !== 'school_life') throw new LevelsRefused()

    await Person.query({ client: this.trx }).where('id', personId).forUpdate()
    const workers = await workersAmong([personId], this.day, this.trx)
    const given = await changeLinks(
      personId,
      async (client) => {
        const levels = await Level.query({ client }).whereIn('id', levelIds)
        if (levels.length < levelIds.length) throw new LinkNotFound()
        const dates = { startsOn: from, endsOn: until }
        const created = await StaffRole.create({ personId, role, ...dates }, { client })
        await created.related('levels').attach(levelIds)
        return created
      },
      this.trx
    )
    const account = await this.closeSessions(personId)
    if (account) await new ActivationService().cancelCode(account.id, this.trx)
    if (account && !workers.has(personId)) await forgetPassword(account, this.trx)
    await this.log('role_given', given)
    await warnManagement(role, this.author.actorId, this.day, this.trx)
    return given
  }

  /**
   * Ends a role after its last day, or at once without any day. A role that
   * would have lasted no day disappears: the log still tells who gave it.
   */
  async end(id: string, on: string | null) {
    const held = await this.lock(id)
    if (on) {
      refusePast(on, this.day)
      if (on < held.startsOn || (held.endsOn && on > held.endsOn)) throw new InvalidLinkDates()
    }
    await keepAnAdmin(this.day, this.trx, async () => {
      if (on) await held.merge({ endsOn: on }).save()
      else if (held.startsOn >= this.day) await this.remove(held)
      else await held.merge({ endsOn: dayBefore(this.day) }).save()
    })
    if (!on) await this.closeSessions(held.personId)
    await this.log('role_ended', held)
    return held
  }

  private async remove(held: StaffRole) {
    await held.related('levels').detach()
    await held.delete()
  }

  /**
   * Finds a role that is not over. The person is locked first, as in every
   * other change.
   */
  private async lock(id: string): Promise<StaffRole> {
    const { trx: client } = this
    const role = await StaffRole.query({ client }).where({ id }).first()
    if (!role) throw new LinkNotFound()

    await Person.query({ client }).where('id', role.personId).forUpdate()
    const current = await StaffRole.query({ client }).where({ id }).first()
    if (!current || (current.endsOn && current.endsOn < this.day)) throw new LinkNotFound()
    return current
  }

  /**
   * Keeps the session of an administrator who changes their own roles.
   */
  private closeSessions(personId: string) {
    return closeSessions(personId, this.trx, this.sessionId ?? undefined)
  }

  private log(kind: 'role_given' | 'role_ended', { personId, role }: StaffRole) {
    return new SecurityLog().record({ kind, personId, detail: role, ...this.author }, this.trx)
  }
}
