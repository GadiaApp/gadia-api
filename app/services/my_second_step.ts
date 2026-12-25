import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author, SecurityEventKind } from '#contracts/logs'
import { canHaveSecondStep, needsSecondStep } from '#contracts/mfa'
import { MfaCompulsory, MfaMissing, MfaNotOffered } from '#exceptions/mfa_exceptions'
import Account from '#models/account'
import type Session from '#models/session'
import KnownDevices from '#services/known_devices'
import MfaService from '#services/mfa_service'
import { warnOwner } from '#services/notices'
import type { Rights } from '#services/rights_service'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'

/**
 * Lets a person choose their own second step
 */
export default class MySecondStep {
  constructor(
    private account: Account,
    private session: Session,
    private rights: Rights,
    private author: Author,
    private mfa = new MfaService()
  ) {}

  async describe() {
    return {
      isEnabled: await this.mfa.isProtected(this.account.id),
      isRequired: this.isRequired,
      isOffered: canHaveSecondStep(this.rights.strictestRoles),
      backupCodes: await this.mfa.countBackupCodes(this.account.id),
    }
  }

  async start() {
    if (!canHaveSecondStep(this.rights.strictestRoles)) throw new MfaNotOffered()
    return this.mfa.start(this.account)
  }

  /**
   * The other sessions were opened without a code: they are closed, and their
   * browsers are no longer known.
   */
  async confirm(code: string, device: string | null) {
    return this.change('mfa_added', async (trx) => {
      const backupCodes = await this.mfa.finish(this.account.id, code, DateTime.now(), trx)
      await this.closeOthers(trx)
      await new KnownDevices().keepOnly(this.account.id, device, trx)
      await warnOwner(this.account, 'second_step_added', trx)
      return { backupCodes }
    })
  }

  async renewBackupCodes() {
    return this.change('backup_codes_renewed', async (trx) => {
      if (!(await this.mfa.isProtected(this.account.id, trx))) throw new MfaMissing()
      await warnOwner(this.account, 'backup_codes_renewed', trx)
      return { backupCodes: await this.mfa.renewBackupCodes(this.account.id, trx) }
    })
  }

  async remove() {
    if (this.isRequired) throw new MfaCompulsory()
    await this.change('mfa_removed', async (trx) => {
      if (!(await this.mfa.remove(this.account.id, trx))) throw new MfaMissing()
      await this.closeOthers(trx)
      await warnOwner(this.account, 'second_step_removed', trx)
    })
  }

  private get isRequired() {
    return needsSecondStep(this.rights.strictestRoles)
  }

  private closeOthers(trx: TransactionClientContract) {
    return new SessionService().closeAll(this.account.id, this.session.id, trx)
  }

  /**
   * Locks the account, as a sign-in does: a session opened at the same time
   * either sees the change or is closed by it.
   */
  private change<Result>(
    kind: SecurityEventKind,
    apply: (trx: TransactionClientContract) => Promise<Result>
  ) {
    const { id, personId } = this.account
    return db.transaction(async (trx) => {
      await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
      const result = await apply(trx)
      await new SecurityLog().record({ kind, personId, ...this.author }, trx)
      return result
    })
  }
}
