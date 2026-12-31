import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { AccountDisabled, AccountNotFound } from '#exceptions/management_exceptions'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import Person from '#models/person'
import AccountService from '#services/account_service'
import ActivationService from '#services/activation_service'
import type { CodeRights } from '#services/code_issuers'
import KnownDevices from '#services/known_devices'
import { keepAnAdmin } from '#services/last_admin'
import { activeOn } from '#services/calendar'
import MfaService from '#services/mfa_service'
import { byLabel, byName, describeName } from '#services/names'
import { warnOwner } from '#services/notices'
import { cancelLinks, forgetRecovery } from '#services/recovery_email'
import { rolesOfAll } from '#services/role_service'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import { unlink } from '#services/sign_in_methods/account_links'
import { readSpaces, waysInto } from '#services/sign_in_methods/space_methods'

/**
 * Changes the accounts of other people. The caller has already checked that they
 * can be managed.
 */
export default class AccountManager {
  constructor(
    private author: Author,
    private trx: TransactionClientContract
  ) {}

  /**
   * Gives a code to each person, and an account to those who have none. Returns
   * what is printed on each sheet, with the ways that the person can use: the codes cannot be read
   * again. "rights" gives
   * those that were needed for each person.
   */
  async issueCodes(personIds: string[], day: string, rights: ReadonlyMap<string, CodeRights>) {
    const { trx: client } = this
    const existing = await Account.query({ client }).whereIn('personId', personIds)
    const disabled = existing.find(({ status }) => status === 'disabled')
    if (disabled) throw new AccountDisabled(disabled.personId)

    const known = new Set(existing.map(({ personId }) => personId))
    const missing = personIds.filter((id) => !known.has(id))
    const created = await new AccountService().create(missing, client)
    const accounts = [...existing, ...created]
    const issued = await new ActivationService().issue(
      accounts.map(({ id }) => id),
      this.author,
      client,
      new Map(accounts.map(({ id, personId }) => [id, rights.get(personId)!]))
    )
    const described = await this.withClasses(personIds, day)
    const roles = await rolesOfAll(personIds, day, client)
    const spaces = await readSpaces(client)
    const waysOf = (personId: string) => {
      const { isGadiaOpen, providers } = waysInto(roles.get(personId) ?? [], spaces)
      return { isGadiaOpen, providers: providers.map(({ name }) => name) }
    }
    const people = new Map(described.map((row) => [row.id, row]))
    const personOf = new Map(accounts.map(({ id, personId }) => [id, personId]))
    return issued
      .map(({ accountId, login, code }) => ({
        ...people.get(personOf.get(accountId)!)!,
        login,
        code,
        ways: waysOf(personOf.get(accountId)!),
      }))
      .sort(byName)
  }

  /**
   * Signs the person out everywhere, and refuses them until the account is
   * enabled again.
   */
  async disable(personId: string, day: string) {
    const account = await this.find(personId)
    if (account.status === 'disabled') return

    await keepAnAdmin(day, this.trx, () => account.merge({ status: 'disabled' }).save())
    await new SessionService().closeAll(account.id, undefined, this.trx)
    await new ActivationService().cancelCode(account.id, this.trx)
    await cancelLinks(account.id, this.trx)
    await this.log('account_disabled', personId)
  }

  /**
   * Gives back the former password and links, if there were some.
   */
  async enable(personId: string) {
    const account = await this.find(personId)
    if (account.status !== 'disabled') return

    const link = await ExternalIdentity.query({ client: this.trx })
      .where('accountId', account.id)
      .first()
    const hasWayIn = account.passwordHash !== null || link !== null
    await account.merge({ status: hasWayIn ? 'active' : 'pending' }).save()
    await this.log('account_enabled', personId)
  }

  /**
   * For someone who lost their phone and their backup codes. They are signed out
   * everywhere: whoever has the phone may still use a session.
   */
  async removeSecondStep(personId: string) {
    const account = await this.find(personId)
    if (!(await new MfaService().remove(account.id, this.trx))) return

    await new SessionService().closeAll(account.id, undefined, this.trx)
    await this.log('mfa_removed', personId)
    await warnOwner(account, 'second_step_removed', this.trx)
  }

  /**
   * For an account that somebody else opens. Whatever could bring them back ends too: the
   * password, the recovery address, the sessions and the known browsers. The person needs a new
   * sheet, unless another link is left.
   */
  async removeLink(personId: string, linkId: string, day: string) {
    const account = await this.find(personId)
    await keepAnAdmin(day, this.trx, async () => {
      await account.merge({ passwordHash: null }).save()
      await unlink(account, linkId, this.author, this.trx)
    })
    await forgetRecovery(account, this.trx)
    await new SessionService().closeAll(account.id, undefined, this.trx)
    await new KnownDevices().forgetAll(account.id, this.trx)
  }

  private log(kind: 'account_disabled' | 'account_enabled' | 'mfa_removed', personId: string) {
    return new SecurityLog().record({ kind, personId, ...this.author }, this.trx)
  }

  private async find(personId: string) {
    const query = Account.query({ client: this.trx }).where({ personId })
    const account = await query.forUpdate().first()
    if (!account) throw new AccountNotFound(personId)
    return account
  }

  /**
   * Names people with their classes, or those of their children, to sort the
   * sheets.
   */
  private async withClasses(ids: string[], day: string) {
    const people = await Person.query({ client: this.trx })
      .whereIn('id', ids)
      .preload('enrolments', (link) => activeOn(link.where('kind', 'class'), day).preload('group'))
      .preload('wards', (ward) =>
        activeOn(ward.whereNot('access', 'none'), day).preload('pupil', (pupil) =>
          pupil.preload('enrolments', (link) =>
            activeOn(link.where('kind', 'class'), day).preload('group')
          )
        )
      )
    return people.map((person) => {
      const pupils = [person, ...person.wards.map(({ pupil }) => pupil)]
      const groups = pupils.flatMap(({ enrolments }) => enrolments.map(({ group }) => group))
      const classes = [...new Map(groups.map(({ id, name }) => [id, { name }])).values()]
      return { ...describeName(person), classes: classes.sort(byLabel).map(({ name }) => name) }
    })
  }
}
