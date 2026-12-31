import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import type { Role } from '#contracts/session'
import { SPACES } from '#contracts/sign_in'
import { AdminNeedsGadia, ProviderUnknown } from '#exceptions/provider_exceptions'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import IdentityProvider from '#models/identity_provider'
import Person from '#models/person'
import SecurityEvent from '#models/security_event'
import { describeName } from '#services/names'
import { warnAboutSignIn } from '#services/notices'
import { rolesOfAll } from '#services/role_service'
import SecurityLog from '#services/security_log'
import { readSpaces } from '#services/sign_in_methods/space_methods'

export interface SpaceChoice {
  role: Role
  isGadiaAllowed: boolean
  providerIds: string[]
  message: string | null
}

export interface SpaceEffect {
  role: Role

  /**
   * People who can come in today, and could no longer
   */
  losing: number

  /**
   * People who first have to link their account
   */
  unlinked: number
}

/**
 * Any constant works, as long as nothing else uses it
 */
const SIGN_IN_LOCK = 4_711_004
const CHANGES_DAYS = 30

/**
 * Two changes at the same time follow each other, those of the providers included.
 */
export const lockSignIn = (trx: TransactionClientContract) =>
  trx.rawQuery('select pg_advisory_xact_lock(?)', [SIGN_IN_LOCK])

/**
 * A message counts too: somebody who stole an account could write a false one.
 */
const isSame = (one: SpaceChoice, other: SpaceChoice) =>
  describe(one) === describe(other) && (one.message || null) === (other.message || null)

/**
 * What the log keeps of a space: "guardian gadia <provider>", or "pupil closed"
 */
function describe({ role, isGadiaAllowed, providerIds }: SpaceChoice) {
  const ways = [...(isGadiaAllowed ? ['gadia'] : []), ...providerIds.toSorted()]
  return [role, ...(ways.length > 0 ? ways : ['closed'])].join(' ')
}

export async function readChoices(client?: TransactionClientContract): Promise<SpaceChoice[]> {
  const spaces = await readSpaces(client)
  return spaces.map(({ providers, ...space }) => ({
    ...space,
    providerIds: providers.map(({ id }) => id),
  }))
}

/**
 * Lists the accounts of each space, with what they can come in with. A person who
 * teaches and has children counts in both.
 */
async function readHolders(day: string) {
  const accounts = await Account.query().whereNot('status', 'disabled')
  const people = accounts.map(({ personId }) => personId)
  const roles = await rolesOfAll(people, day)
  const links = new Map<string, Set<string>>()
  for (const { accountId, providerId } of await ExternalIdentity.all()) {
    links.set(accountId, (links.get(accountId) ?? new Set()).add(providerId))
  }
  const holders = new Map(SPACES.map((role) => [role as Role, [] as Holder[]]))
  for (const { id, personId, passwordHash } of accounts) {
    const holder = { hasPassword: passwordHash !== null, providerIds: links.get(id) ?? new Set() }
    for (const role of roles.get(personId) ?? []) holders.get(role)!.push(holder)
  }
  return holders
}

interface Holder {
  hasPassword: boolean
  providerIds: Set<string>
}

const isLinked = ({ providerIds }: Holder, among: string[]) =>
  among.some((id) => providerIds.has(id))

const comesIn = (holder: Holder, { isGadiaAllowed, providerIds }: SpaceChoice) =>
  (isGadiaAllowed && holder.hasPassword) || isLinked(holder, providerIds)

async function choicesByRole(client?: TransactionClientContract) {
  const choices = await readChoices(client)
  return new Map(choices.map((choice) => [choice.role, choice]))
}

/**
 * Describes the spaces for the settings, with how many people have linked their
 * account to a provider that is on.
 */
export async function describeSpaces(day: string) {
  const holders = await readHolders(day)
  const providers = await IdentityProvider.query().where('isActive', true)
  const active = providers.map(({ id }) => id)
  const choices = await readChoices()
  return choices.map((choice) => {
    const people = holders.get(choice.role)!
    const linked = people.filter((holder) => isLinked(holder, active)).length
    return { ...choice, people: people.length, linked }
  })
}

/**
 * Tells what a choice would do, and changes nothing.
 */
export async function previewSpaces(choices: SpaceChoice[], day: string): Promise<SpaceEffect[]> {
  await refuseWrong(choices)
  const holders = await readHolders(day)
  const former = await choicesByRole()
  return choices.map((choice) => {
    const people = holders.get(choice.role)!
    const isLeftToProviders = !choice.isGadiaAllowed && choice.providerIds.length > 0
    return {
      role: choice.role,
      losing: people.filter(
        (holder) => comesIn(holder, former.get(choice.role)!) && !comesIn(holder, choice)
      ).length,
      unlinked: isLeftToProviders
        ? people.filter((holder) => !isLinked(holder, choice.providerIds)).length
        : 0,
    }
  })
}

async function refuseWrong(choices: SpaceChoice[], trx?: TransactionClientContract) {
  if (choices.some(({ role, isGadiaAllowed }) => role === 'admin' && !isGadiaAllowed)) {
    throw new AdminNeedsGadia()
  }
  const asked = [...new Set(choices.flatMap(({ providerIds }) => providerIds))]
  const found = await IdentityProvider.query({ client: trx })
    .whereIn('id', asked)
    .where('isActive', true)
  if (found.length < asked.length) throw new ProviderUnknown()
}

/**
 * Applies the choices. The passwords and the links stay: changing one's mind gives
 * them back. The lock is held by whoever calls it.
 */
export async function writeSpaces(
  choices: SpaceChoice[],
  author: Author,
  trx: TransactionClientContract
): Promise<boolean> {
  await refuseWrong(choices, trx)
  const former = await choicesByRole(trx)
  let hasChanged = false
  for (const choice of choices) {
    const { role, isGadiaAllowed, providerIds, message } = choice
    const settings = { role, is_gadia_allowed: isGadiaAllowed, message: message || null }
    await trx.table('space_settings').knexQuery.insert(settings).onConflict('role').merge()
    await trx.from('space_providers').where({ role }).delete()
    const rows = providerIds.map((id) => ({ role, provider_id: id }))
    if (rows.length > 0) await trx.table('space_providers').multiInsert(rows)

    if (isSame(choice, former.get(role)!)) continue
    hasChanged = true
    const entry = { kind: 'sign_in_methods_changed' as const, personId: null }
    await new SecurityLog().record({ ...entry, detail: describe(choice), ...author }, trx)
  }
  return hasChanged
}

export async function chooseSpaces(
  choices: SpaceChoice[],
  author: Author,
  day: string,
  trx: TransactionClientContract
) {
  await lockSignIn(trx)
  if (await writeSpaces(choices, author, trx)) await warnAboutSignIn(author.actorId, day, trx)
}

/**
 * Lets Gadia accounts open these spaces, and leaves their providers. Tells how many people have no
 * password there: they need a printed code first.
 */
export async function openToGadia(
  roles: Role[],
  author: Author,
  day: string,
  trx: TransactionClientContract
) {
  await lockSignIn(trx)
  const choices = await readChoices(trx)
  const opened = choices
    .filter(({ role }) => roles.includes(role))
    .map((choice) => ({ ...choice, isGadiaAllowed: true }))
  if (await writeSpaces(opened, author, trx)) await warnAboutSignIn(author.actorId, day, trx)
  const holders = await readHolders(day)
  return opened.map(({ role }) => ({
    role,
    withoutPassword: holders.get(role)!.filter(({ hasPassword }) => !hasPassword).length,
  }))
}

/**
 * Tells the sign-in page what to offer. The administrators do not count: their
 * account opens their space in any case.
 */
export async function readMethods() {
  const spaces = await readSpaces()
  const providers = new Map(
    spaces.flatMap((space) => space.providers).map((provider) => [provider.id, provider])
  )
  return {
    isGadiaOpen: spaces.some(({ role, isGadiaAllowed }) => role !== 'admin' && isGadiaAllowed),
    providers: [...providers.values()],
  }
}

/**
 * Lists the last changes for the home page of the management: who changed what, and
 * how each space is opened since.
 */
export async function listSignInChanges() {
  const events = await SecurityEvent.query()
    .whereIn('kind', ['identity_provider_changed', 'sign_in_methods_changed'])
    .where('createdAt', '>', DateTime.now().minus({ days: CHANGES_DAYS }).toJSDate())
    .orderBy('createdAt', 'desc')
  const actorIds = events.flatMap(({ actorId }) => actorId ?? [])
  const people = await Person.findMany([...new Set(actorIds)])
  const names = new Map(people.map((person) => [person.id, describeName(person)]))
  const all = await IdentityProvider.all()
  const providers = new Map(all.map((provider) => [provider.id, provider.name]))
  return events.map(({ id, kind, detail, createdAt, actorId }) => {
    const [role, ...ways] = (detail ?? '').split(' ')
    const isSpace = kind === 'sign_in_methods_changed'
    return {
      id,
      createdAt: createdAt.toUTC().toISO()!,
      actor: (actorId && names.get(actorId)) || null,
      byServer: actorId === null,
      provider: isSpace ? null : detail,
      space: isSpace
        ? {
            role: role as Role,
            isGadiaAllowed: ways.includes('gadia'),
            providers: ways.flatMap((way) => providers.get(way) ?? []),
          }
        : null,
    }
  })
}

/**
 * Closes the sessions that a provider opened
 */
export const closeSessionsFrom = (providerId: string, trx: TransactionClientContract) =>
  trx
    .from('sessions')
    .whereIn(
      'external_identity_id',
      db.from('external_identities').where({ provider_id: providerId }).select('id')
    )
    .delete()
