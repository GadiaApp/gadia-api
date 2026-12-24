import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type Account from '#models/account'
import Person from '#models/person'
import { withoutAccents } from '#services/login_name'
import { describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { rolesOfAll } from '#services/role_service'

const PER_PAGE = 50

const FULL_NAME = `unaccent(lower(
  first_name || ' ' || last_name || ' ' || coalesce(usage_name, '')))`

const describeAccount = (account: Account | null) =>
  account && { login: account.login, status: account.status }

/**
 * Finds people by their names, among those whose account can be managed or
 * seen. It never gives a contact detail.
 */
export default class PeopleDirectory {
  constructor(private rights: Rights) {}

  async search(typed: string, page: number) {
    const query = this.visible()
    for (const word of withoutAccents(typed).split(/[\s\p{C}]+/u)) {
      query.whereRaw(`${FULL_NAME} like ?`, [`%${word.replace(/[\\%_]/g, String.raw`\$&`)}%`])
    }
    const found = await query
      .preload('account')
      .orderByRaw("unaccent(lower(coalesce(nullif(usage_name, ''), last_name)))")
      .orderByRaw('unaccent(lower(first_name)), id')
      .paginate(page, PER_PAGE)
    return { total: found.total, people: await this.describe(found.all()) }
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
