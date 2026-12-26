import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { AccountState, PeopleFilters, PersonKind } from '#contracts/people'
import type { Grant } from '#contracts/rights'
import type Account from '#models/account'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { activeOn } from '#services/calendar'
import { matchNames } from '#services/name_search'
import { describeName } from '#services/names'
import PeopleDetails from '#services/people_details'
import type { Rights } from '#services/rights_service'
import { rolesOfAll } from '#services/role_service'
import { keepToActivate } from '#services/year_preparation'

const PER_PAGE = 50

type PeopleQuery = ModelQueryBuilderContract<typeof Person>

const describeAccount = (account: Account | null) =>
  account && { login: account.login, status: account.status }

/**
 * Tells what a search in the list shows, for the log, and the rights that allow
 * it: none when the class is out of reach.
 */
export async function explainSearch(rights: Rights, groupId?: string) {
  if (!groupId) {
    const target = { kind: 'list' as const, id: null }
    return { target, grants: rights.of('family_account.manage') }
  }
  const grant = await rights.explainGroup('family_account.manage', groupId)
  const grants: Grant[] = grant ? [grant] : []
  return { target: { kind: 'group' as const, id: groupId }, grants }
}

/**
 * Finds people by their names, among those whose account can be managed or
 * seen. It never gives a contact detail.
 */
export default class PeopleDirectory {
  constructor(private rights: Rights) {}

  async search(filters: PeopleFilters, page: number) {
    const { query } = await this.matching(filters)
    const found = await query.paginate(page, PER_PAGE)
    return { total: found.total, people: await this.describeAll(found.all()) }
  }

  /**
   * The same list as the search, without its pages
   */
  async listAll(filters: PeopleFilters) {
    const { query } = await this.matching(filters)
    return this.describeAll(await query)
  }

  /**
   * Returns the query in an object: alone, it would run as soon as it is awaited.
   */
  private async matching(filters: PeopleFilters) {
    const { search = '', groupId, toActivateFor, kind, status } = filters
    const query = this.visible()
    matchNames(query, search)
    if (groupId) this.keepGroup(query, groupId)
    if (toActivateFor) await this.keepYear(query, toActivateFor)
    if (kind) this.keepKind(query, kind)
    if (status) this.keepStatus(query, status)
    query
      .preload('account')
      .orderByRaw("unaccent(lower(coalesce(nullif(usage_name, ''), last_name)))")
      .orderByRaw('unaccent(lower(first_name)), id')
    return { query }
  }

  private async describeAll(found: Person[]) {
    const people = await this.describe(found)
    const detailsOf = await new PeopleDetails(this.rights).of(people.map(({ id }) => id))
    return people.map((person) => ({ ...person, ...detailsOf(person.id) }))
  }

  async describe(people: Person[], client?: QueryClientContract) {
    const roles = await rolesOfAll(
      people.map(({ id }) => id),
      this.rights.day,
      client
    )
    return people.map((person) => ({
      ...describeName(person),
      roles: roles.get(person.id) ?? [],
      account: describeAccount(person.account),
    }))
  }

  /**
   * Keeps the pupils of a class and their guardians. The caller has checked that
   * the class can be seen, but a pupil of another level can be in a group.
   */
  private keepGroup(query: PeopleQuery, groupId: string) {
    const { day } = this.rights
    query.where((either) => {
      either.whereHas('enrolments', (link) => activeOn(link.where({ groupId }), day))
      either.orWhereHas('wards', (link) =>
        activeOn(link.whereNot('access', 'none'), day)
          .where(this.rights.pupils('family_account.manage', 'pupil_id'))
          .whereHas('pupil', (pupil) =>
            pupil.whereHas('enrolments', (own) => activeOn(own.where({ groupId }), day))
          )
      )
    })
  }

  private async keepYear(query: PeopleQuery, yearId: string) {
    const year = await SchoolYear.find(yearId)
    if (!year) throw new StructureNotFound()
    keepToActivate(query, year, this.rights, 'family_account.manage')
  }

  /**
   * Counts the links that have not started: the codes are printed before the
   * first day of school.
   */
  private keepKind(query: PeopleQuery, kind: PersonKind) {
    const isOpen = (link: any) =>
      link.where((end: any) => end.whereNull('ends_on').orWhere('ends_on', '>=', this.rights.day))
    if (kind === 'pupil') query.whereHas('enrolments', isOpen)
    if (kind === 'guardian') {
      query.whereHas('wards', (link) => isOpen(link.whereNot('access', 'none')))
    }
    if (kind === 'staff') {
      query.where((either) => either.whereHas('staffRoles', isOpen).orWhereHas('teachings', isOpen))
    }
  }

  private keepStatus(query: PeopleQuery, status: AccountState) {
    if (status === 'none') query.whereDoesntHave('account', () => {})
    else query.whereHas('account', (account) => account.where({ status }))
  }

  private visible() {
    const { rights } = this
    const isPupil = rights.pupils('family_account.manage')
    const isPupilOfLink = rights.pupils('family_account.manage', 'pupil_id')
    return Person.query().where((either) => {
      either.where(isPupil)
      either.orWhereHas('wards', (link) => link.where(isPupilOfLink))
      if (!rights.can('staff.manage')) return

      either.orWhereHas('staffRoles', () => {})
      either.orWhereHas('teachings', () => {})
      either.orWhere((nobody) =>
        nobody.whereDoesntHave('enrolments', () => {}).whereDoesntHave('wards', () => {})
      )
    })
  }
}
