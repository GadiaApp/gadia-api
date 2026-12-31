import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import encryption from '@adonisjs/core/services/encryption'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import type { Role } from '#contracts/session'
import {
  OnlyWayIn,
  ProviderExists,
  ProviderLinked,
  ProviderNotFound,
  SecretNeeded,
} from '#exceptions/provider_exceptions'
import ExternalIdentity from '#models/external_identity'
import IdentityProvider from '#models/identity_provider'
import { warnAboutSignIn } from '#services/notices'
import SecurityLog from '#services/security_log'
import {
  type CheckOutcome,
  checkAccess,
  type ProviderAccess,
  type ProviderKeys,
} from '#services/sign_in_methods/provider_client'
import {
  closeSessionsFrom,
  lockSignIn,
  readChoices,
  writeSpaces,
} from '#services/sign_in_methods/space_settings'
import env from '#start/env'

interface NewProvider extends ProviderKeys {
  name: string
}

interface ProviderChange extends Omit<NewProvider, 'clientSecret'> {
  clientSecret?: string
  isActive: boolean

  /**
   * What to do with the spaces that only this provider opens, when it is switched off
   */
  instead?: { role: Role; isGadiaAllowed: boolean }[]
}

interface Check extends Omit<ProviderKeys, 'clientSecret'> {
  id?: string
  clientSecret?: string
}

/**
 * Same text for the different ways to write an address
 */
const addressOf = (issuer: string) => new URL(issuer).href.replace(/\/+$/, '')

const purposeOf = (id: string) => `identity-provider:${id}`
const seal = (id: string, secret: string) => encryption.encrypt(secret, { purpose: purposeOf(id) })

/**
 * Null when the key of the instance has changed
 */
const openSecret = ({ id, clientSecret }: IdentityProvider) =>
  encryption.decrypt<string>(clientSecret, purposeOf(id))

/**
 * Address that the provider sends people back to. It is given to its administrator.
 */
export const returnUrlOf = (id: string) =>
  new URL(`/api/auth/providers/${id}/return`, env.get('APP_URL')).href

/**
 * Address that the provider tells when somebody signs out there
 */
const logoutUrlOf = (id: string) =>
  new URL(`/api/auth/providers/${id}/logout`, env.get('APP_URL')).href

/**
 * Address that a provider can send people to, once they have signed out there
 */
export const signInPageUrl = () => new URL('/connexion', env.get('APP_URL')).href

/**
 * Finds a provider that people can use, or null: it can be off, or its secret can no
 * longer be read.
 */
export async function openProvider(
  id: string,
  client?: TransactionClientContract
): Promise<ProviderAccess | null> {
  const provider = await IdentityProvider.query({ client }).where({ id, isActive: true }).first()
  const clientSecret = provider && openSecret(provider)
  if (!provider || !clientSecret) return null
  const { name, issuer, clientId, updatedAt } = provider
  return { id, name, issuer, clientId, clientSecret, updatedAt }
}

/**
 * Never gives a secret: only the day it was saved, and whether it can still be read.
 */
export async function listProviders() {
  const providers = await IdentityProvider.query().orderBy('createdAt').orderBy('id')
  const links = await ExternalIdentity.query().select('providerId')
  return providers.map((provider) => {
    const { id, name, issuer, clientId, isActive, lastCheckedAt, lastCheckWorked } = provider
    return {
      ...{ id, name, issuer, clientId, isActive },
      isReadable: openSecret(provider) !== null,
      linkCount: links.filter(({ providerId }) => providerId === id).length,
      returnUrl: returnUrlOf(id),
      logoutUrl: logoutUrlOf(id),
      secretSavedAt: provider.secretSavedAt.toUTC().toISO()!,
      lastCheck: lastCheckedAt && {
        at: lastCheckedAt.toUTC().toISO()!,
        worked: lastCheckWorked === true,
      },
    }
  })
}

/**
 * Tries an address, an identifier and a secret. The saved secret is only used for
 * the address that it was saved with: it would otherwise be sent to anybody. The result
 * is kept only when it is about what is saved.
 */
export async function checkProvider({ id, clientSecret, ...keys }: Check): Promise<CheckOutcome> {
  const provider = id ? await IdentityProvider.find(id) : null
  if (id && !provider) throw new ProviderNotFound()
  const isSaved = provider?.issuer === keys.issuer
  const secret = clientSecret ?? (isSaved ? openSecret(provider) : null)
  if (!secret) throw new SecretNeeded()

  const outcome = await checkAccess({ ...keys, clientSecret: secret })
  const isSavedTried = isSaved && !clientSecret && keys.clientId === provider.clientId
  if (isSavedTried) {
    const result = { last_checked_at: new Date(), last_check_worked: outcome === 'found' }
    await IdentityProvider.query().where('id', provider.id).update(result)
  }
  return outcome
}

/**
 * Changes the providers of the school. Each change is told to the other
 * administrators and to the management.
 */
export default class IdentityProviders {
  constructor(
    private author: Author,
    private day: string,
    private trx: TransactionClientContract
  ) {}

  /**
   * A new provider is off: it opens nothing until the school says so.
   */
  async create({ clientSecret, ...values }: NewProvider): Promise<string> {
    await lockSignIn(this.trx)
    await this.refuseSame(values.issuer)
    const id = randomUUID()
    const secret = { clientSecret: seal(id, clientSecret), secretSavedAt: DateTime.now() }
    await IdentityProvider.create(
      { id, ...values, ...secret, isActive: false },
      { client: this.trx }
    )
    await this.tell(values.name)
    return id
  }

  /**
   * The sessions of a provider that is switched off are closed last: a sign-in in progress
   * has then ended, or finds it off.
   */
  async update(id: string, { clientSecret, instead = [], ...values }: ProviderChange) {
    await lockSignIn(this.trx)
    const provider = await IdentityProvider.query({ client: this.trx }).where({ id }).first()
    if (!provider) throw new ProviderNotFound()

    if (values.issuer !== provider.issuer) {
      if (!clientSecret) throw new SecretNeeded()
      await this.refuseSame(values.issuer, id)
      const link = await ExternalIdentity.query({ client: this.trx })
        .where('providerId', id)
        .first()
      const isMoved = addressOf(values.issuer) !== addressOf(provider.issuer)
      if (link && isMoved) throw new ProviderLinked()
    }
    const isSwitchedOff = provider.isActive && !values.isActive
    if (isSwitchedOff) await this.leaveSpaces(id, instead)
    const secret = clientSecret && {
      clientSecret: seal(id, clientSecret),
      secretSavedAt: DateTime.now(),
    }
    await provider.merge({ ...values, ...secret }).save()
    if (isSwitchedOff) await closeSessionsFrom(id, this.trx)
    await this.tell(values.name)
  }

  /**
   * Coming back must not open a space by itself. The links stay.
   */
  private async leaveSpaces(id: string, instead: { role: Role; isGadiaAllowed: boolean }[]) {
    const choices = await readChoices(this.trx)
    const answers = new Map(instead.map(({ role, isGadiaAllowed }) => [role, isGadiaAllowed]))
    const used = choices.filter(({ providerIds }) => providerIds.includes(id))
    const alone = used.filter(
      ({ isGadiaAllowed, providerIds }) => !isGadiaAllowed && providerIds.length === 1
    )
    const left = alone.filter(({ role }) => !answers.has(role))
    if (left.length > 0) throw new OnlyWayIn(left.length)

    const next = used.map((choice) => ({
      ...choice,
      providerIds: choice.providerIds.filter((one) => one !== id),
      isGadiaAllowed: alone.includes(choice) ? answers.get(choice.role)! : choice.isGadiaAllowed,
    }))
    await writeSpaces(next, this.author, this.trx)
  }

  /**
   * One person of a provider would otherwise be linked to two accounts.
   */
  private async refuseSame(issuer: string, id?: string) {
    const all = await IdentityProvider.query({ client: this.trx })
    const address = addressOf(issuer)
    if (all.some((one) => one.id !== id && addressOf(one.issuer) === address)) {
      throw new ProviderExists()
    }
  }

  private async tell(name: string) {
    const entry = { kind: 'identity_provider_changed' as const, personId: null, detail: name }
    await new SecurityLog().record({ ...entry, ...this.author }, this.trx)
    await warnAboutSignIn(this.author.actorId, this.day, this.trx)
  }
}
