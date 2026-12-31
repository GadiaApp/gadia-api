import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import type { Role } from '#contracts/session'
import type { Entry } from '#contracts/sign_in'
import {
  CodeExpired,
  IdentityTaken,
  LinkNotFound,
  NoPendingLink,
  SecondStepNeeded,
  SomebodyElse,
  WrongLinkProof,
} from '#exceptions/provider_exceptions'
import {
  SpaceClosed,
  TooManyAttempts,
  WrongCode,
  WrongCredentials,
} from '#exceptions/sign_in_exceptions'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import IdentityProvider from '#models/identity_provider'
import Person from '#models/person'
import SecurityEvent from '#models/security_event'
import ActivationService from '#services/activation_service'
import { today } from '#services/calendar'
import type { CurrentSession } from '#services/current_session'
import KnownDevices from '#services/known_devices'
import { keepAnAdmin } from '#services/last_admin'
import LoginAttempts from '#services/login_attempts'
import { normalizeLogin } from '#services/login_name'
import MfaService from '#services/mfa_service'
import { describeName } from '#services/names'
import { warnOwner } from '#services/notices'
import PasswordService from '#services/password_service'
import { forgetRecovery } from '#services/recovery_email'
import RightsService from '#services/rights_service'
import { rolesOf } from '#services/role_service'
import SecondStepService from '#services/second_step_service'
import { hashToken } from '#services/secret'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import type { PendingLink } from '#services/sign_in_methods/pending_link'
import { isEnough } from '#services/sign_in_methods/outside_sign_in'
import { isPersonalDevice } from '#services/personal_devices'
import { openRoles, readSpaces, waysInto } from '#services/sign_in_methods/space_methods'
import SignInService, { type Browser } from '#services/sign_in_service'

/**
 * What a person gives to show that an account is theirs: the code of their sheet, or
 * their password
 */
export interface LinkProof {
  login: string
  code?: string
  password?: string

  /**
   * Code of the second step, when the account has one
   */
  secondCode?: string
}

const isDuplicate = (error: unknown) => (error as { code?: string } | null)?.code === '23505'

/**
 * Links an account to people whom a provider knows. Only the person does it, with
 * something that the school or they alone have: never because two names are the same.
 */
export default class AccountLinks {
  constructor(
    private activation = new ActivationService(),
    private attempts = new LoginAttempts(),
    private log = new SecurityLog(),
    private mfa = new MfaService(),
    private passwords = new PasswordService()
  ) {}

  /**
   * Links the account and signs the person in. Every reason to refuse comes before the
   * printed code is used: a sheet is never spent for nothing. A second step is asked before
   * the link is made: a stolen password would otherwise give a lasting way in. A session that
   * already opens as much stays: "kept". A printed code ends the former ways in, as it does
   * when a password is chosen with it.
   */
  async link(
    pending: PendingLink,
    proof: LinkProof,
    browser: Browser,
    current: CurrentSession | null
  ) {
    const attempt = await this.attempts.reserve(proof.login, browser.device)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)
    const account = await this.findOwner(proof, browser, attempt)
    await this.attempts.clear(attempt.key)

    if (current && current.account.id !== account.id) throw new SomebodyElse()
    await this.refuseTaken(pending, account.id)
    await this.refuseClosed(account.personId, pending.providerId)
    if (await this.mfa.isProtected(account.id)) {
      if (!proof.secondCode) throw new SecondStepNeeded()
      await new SecondStepService().check(account, proof.secondCode, browser)
    }

    const entry: Entry = { kind: 'provider', providerId: pending.providerId }
    const isKept = current?.step === 'done' && (await isEnough(current, entry))
    try {
      return await db.transaction(async (trx) => {
        const { link, owner, providerName } = await this.write(
          pending,
          proof,
          account,
          browser,
          trx
        )
        if (proof.code)
          await this.endFormerWays(owner, isKept ? current.session.id : undefined, trx)
        if (isKept) return 'kept' as const
        return this.open(pending, link, owner, providerName, browser, trx)
      })
    } catch (error) {
      throw isDuplicate(error) ? new IdentityTaken() : error
    }
  }

  private async write(
    pending: PendingLink,
    proof: LinkProof,
    found: Account,
    browser: Browser,
    trx: TransactionClientContract
  ) {
    const lock = Account.query({ client: trx }).where('id', found.id).forUpdate()
    const account = await lock.firstOrFail()
    const provider = await IdentityProvider.query({ client: trx })
      .where({ id: pending.providerId, isActive: true })
      .forShare()
      .first()
    if (!provider) throw new NoPendingLink()
    const isSame = account.passwordHash === found.passwordHash && account.status === found.status
    if (!isSame) throw new WrongCredentials()
    const isUnproved = !proof.secondCode && (await this.mfa.isProtected(account.id, trx))
    if (isUnproved) throw new SecondStepNeeded()
    if (proof.code) await this.activation.useCode(account.id, proof.code, trx)

    const { providerId, subject } = pending
    const values = { providerId, subject, accountId: account.id }
    const known = await ExternalIdentity.query({ client: trx }).where(values).first()
    const link = known ?? (await ExternalIdentity.create(values, { client: trx }))
    await account.merge({ status: 'active' }).save()

    if (!known) {
      const { personId } = account
      const entry = { personId, actorId: personId, source: browser, detail: provider.name }
      await this.log.record({ kind: 'provider_linked', ...entry }, trx)
      await warnOwner(account, 'provider_linked', trx)
    }
    return { link, owner: account, providerName: provider.name }
  }

  /**
   * The school prints a sheet for who lost their account: somebody else may know the password.
   * The other links stay, as after an activation. The owner is warned of the link before their
   * address is forgotten.
   */
  private async endFormerWays(
    account: Account,
    keptSessionId: string | undefined,
    trx: TransactionClientContract
  ) {
    if (account.passwordHash !== null) {
      await keepAnAdmin(today(), trx, () => account.merge({ passwordHash: null }).save())
    }
    await forgetRecovery(account, trx)
    await new SessionService().closeAll(account.id, keptSessionId, trx)
    await new KnownDevices().forgetAll(account.id, trx)
  }

  private async open(
    { sessionId }: PendingLink,
    link: ExternalIdentity,
    account: Account,
    providerName: string,
    browser: Browser,
    trx: TransactionClientContract
  ) {
    const { personId } = account
    const entry = { personId, actorId: personId, source: browser, detail: providerName }
    await this.log.record({ kind: 'signed_in', ...entry }, trx)
    const sessionHash = sessionId && hashToken(sessionId)
    const outside = { identityId: link.id, sessionHash, providerName }
    const opening = { ...outside, isProved: true }
    const isShared = !(await isPersonalDevice(account.id, browser.device, trx))
    const place = { ...browser, isShared }
    return new SignInService().openSession(account, place, trx, true, opening)
  }

  /**
   * Finds the account that the proof opens. The refusals are the same for an unknown login.
   */
  private async findOwner(
    { login, code, password = '' }: LinkProof,
    browser: Browser,
    { remaining, startsWait }: { remaining: number; startsWait: boolean }
  ): Promise<Account> {
    if (code) {
      try {
        return await this.activation.findAccount(login, code, browser)
      } catch (error) {
        if (!(error instanceof WrongCode)) throw error
        const expiredAt = await this.activation.expiryOf(login, code)
        throw expiredAt
          ? new CodeExpired(expiredAt.toUTC().toISO()!)
          : new WrongLinkProof(remaining)
      }
    }

    const account = await Account.findBy('login', normalizeLogin(login))
    const stored = account?.status === 'active' ? account.passwordHash : null
    if ((await this.passwords.verify(stored, password)) && account) return account
    const entry = { personId: account?.personId ?? null, actorId: null, source: browser }
    await this.log.record({ kind: 'sign_in_failed', ...entry })
    if (startsWait) await this.log.record({ kind: 'sign_in_blocked', ...entry })
    throw new WrongLinkProof(remaining)
  }

  private async refuseTaken({ providerId, subject }: PendingLink, accountId: string) {
    const link = await ExternalIdentity.query().where({ providerId, subject }).first()
    if (link && link.accountId !== accountId) throw new IdentityTaken()
  }

  /**
   * The school may have changed its mind while the person was typing.
   */
  private async refuseClosed(personId: string, providerId: string) {
    const entry: Entry = { kind: 'provider', providerId }
    const { isClosed } = await new RightsService().load(personId, today(), entry)
    if (isClosed) throw new SpaceClosed()
  }
}

export interface ShownLink {
  id: string
  provider: string
  linkedAt: string
  lastUsedAt: string | null

  /**
   * Spaces of the person that it opens today
   */
  opens: Role[]
}

/**
 * Lists the links of an account, the first one first. Never says who the person is for the
 * provider.
 */
export async function listLinks(
  { id, personId }: Account,
  day: string,
  client?: TransactionClientContract
): Promise<ShownLink[]> {
  const links = await ExternalIdentity.query({ client })
    .where('accountId', id)
    .preload('provider')
    .orderBy('createdAt')
  if (links.length === 0) return []

  const held = await rolesOf(personId, day, client)
  const shown: ShownLink[] = []
  for (const link of links) {
    const open = await openRoles({ kind: 'provider', providerId: link.providerId }, client)
    shown.push({
      id: link.id,
      provider: link.provider.name,
      linkedAt: link.createdAt.toUTC().toISO()!,
      lastUsedAt: link.lastUsedAt?.toUTC().toISO() ?? null,
      opens: held.map(({ role }) => role).filter((role) => open.has(role)),
    })
  }
  return shown
}

/**
 * Lists the providers that open a space of this person: linking another one would give nothing.
 */
export async function listProvidersFor(personId: string, day: string) {
  const held = await rolesOf(personId, day)
  const roles = held.map(({ role }) => role)
  return waysInto(roles, await readSpaces()).providers
}

/**
 * Tells who removed a link of this person for the last time
 */
export async function readLastUnlinked(personId: string, client?: TransactionClientContract) {
  const event = await SecurityEvent.query({ client })
    .where({ kind: 'provider_unlinked', personId })
    .orderBy('createdAt', 'desc')
    .first()
  if (!event) return null
  const actor = event.actorId ? await Person.find(event.actorId, { client }) : null
  return { at: event.createdAt.toUTC().toISO()!, by: actor && describeName(actor) }
}

/**
 * Removes a link: its sessions end with it. Without any other way in, the account waits for a
 * new sheet. Its browsers are asked about again. The account is locked by whoever calls it.
 */
export async function unlink(
  account: Account,
  linkId: string,
  author: Author,
  trx: TransactionClientContract
) {
  const link = await ExternalIdentity.query({ client: trx })
    .where({ id: linkId, accountId: account.id })
    .preload('provider')
    .first()
  if (!link) throw new LinkNotFound()

  await link.delete()
  const left = await ExternalIdentity.query({ client: trx }).where('accountId', account.id).first()
  if (!left && account.passwordHash === null && account.status === 'active') {
    await account.merge({ status: 'pending' }).save()
  }
  await trx.from('known_devices').where('account_id', account.id).update({ is_personal: null })
  const { personId } = account
  const entry = { kind: 'provider_unlinked' as const, personId, detail: link.provider.name }
  await new SecurityLog().record({ ...entry, ...author }, trx)
  await warnOwner(account, 'provider_unlinked', trx)
}
