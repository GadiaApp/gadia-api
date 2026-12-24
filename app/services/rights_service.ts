import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { type Action, type Grant, grantsOf } from '#contracts/rights'
import type { Role } from '#contracts/session'
import { type Fragment, groupsOf, pupilsOf } from '#services/pupil_scope'
import { rolesOf } from '#services/role_service'

interface Filterable {
  whereRaw(sql: string, bindings?: any): unknown
}

/**
 * What a person can do on a day. It is read again for each request.
 */
export class Rights {
  constructor(
    readonly personId: string,
    readonly day: string,
    readonly roles: Role[],
    readonly strictestRoles: Role[],
    private grants: Grant[],
    private client: QueryClientContract
  ) {}

  can(action: Action): boolean {
    return this.grants.some((grant) => grant.action === action)
  }

  /**
   * Keeps the people whom an action applies to, in a query on "people".
   */
  pupils(action: Action) {
    return this.filter(
      'people.id',
      this.of(action).map((grant) => pupilsOf(grant, this.day))
    )
  }

  /**
   * Keeps the classes and groups whose pupils can be listed, in a query on
   * "groups".
   */
  groups(action: Action) {
    const fragments = this.of(action).map((grant) => groupsOf(grant, this.day))
    return this.filter(
      'groups.id',
      fragments.filter((fragment) => fragment !== null)
    )
  }

  /**
   * Tells why an action is allowed on a pupil, or null when it is not. A right
   * of the person comes before a right that was lent to them.
   */
  async explain(action: Action, pupilId: string): Promise<Grant | null> {
    return this.firstThatCovers(this.of(action), pupilId, (grant) => pupilsOf(grant, this.day))
  }

  /**
   * Tells why the pupils of a class or group can be listed, or null.
   */
  async explainGroup(action: Action, groupId: string): Promise<Grant | null> {
    return this.firstThatCovers(this.of(action), groupId, (grant) => groupsOf(grant, this.day))
  }

  /**
   * Lists the reasons to do something, the own rights of the person first.
   */
  of(action: Action): Grant[] {
    const grants = this.grants.filter((grant) => grant.action === action)
    return [
      ...grants.filter(({ lentBy }) => lentBy === null),
      ...grants.filter(({ lentBy }) => lentBy !== null),
    ]
  }

  private filter(column: string, fragments: Fragment[]) {
    const sql = fragments.map((fragment) => fragment.sql).join(' union all ')
    const bindings = fragments.flatMap((fragment) => fragment.bindings)
    return (query: Filterable) => {
      if (fragments.length === 0) query.whereRaw('false')
      else query.whereRaw(`${column} in (${sql})`, bindings)
    }
  }

  private async firstThatCovers(
    grants: Grant[],
    id: string,
    listOf: (grant: Grant) => Fragment | null
  ): Promise<Grant | null> {
    for (const grant of grants) {
      const list = listOf(grant)
      if (!list) continue
      const { rows } = await this.client.rawQuery(`select ?::uuid in (${list.sql}) as covered`, [
        id,
        ...list.bindings,
      ] as any)
      if (rows[0].covered) return grant
    }
    return null
  }
}

export default class RightsService {
  async load(
    personId: string,
    day: string,
    client: QueryClientContract = db.connection()
  ): Promise<Rights> {
    const held = await rolesOf(personId, day, client)
    const roles = held.map(({ role }) => role)
    return new Rights(personId, day, roles, roles, grantsOf(personId, held, new Set()), client)
  }
}
