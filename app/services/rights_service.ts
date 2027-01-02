import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import {
  ACTIONS,
  type Action,
  type Grant,
  type RightSetting,
  fullAccessGrants,
  grantsOf,
  headTeacherGrants,
  isLendable,
  isWork,
} from '#contracts/rights'
import type { Role } from '#contracts/session'
import type { Entry } from '#contracts/sign_in'
import { type Fragment, groupsOf, pupilsOf } from '#services/pupil_scope'
import RightSettings from '#services/right_settings'
import { rolesOf } from '#services/role_service'
import { openRoles } from '#services/sign_in_methods/space_methods'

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

    /**
     * How the person came in: it decides which of their roles count
     */
    readonly entry: Entry,
    readonly roles: Role[],

    /**
     * Roles of the person whose space this way does not open
     */
    readonly closedRoles: Role[],

    /**
     * Roles that decide how careful a session is, closed ones included
     */
    readonly strictestRoles: Role[],
    private grants: Grant[],
    private client: QueryClientContract
  ) {}

  /**
   * Every action allowed on somebody, once
   */
  get actions(): Action[] {
    return ACTIONS.filter((action) => this.can(action))
  }

  /**
   * Nothing is open to somebody who has a place in the school
   */
  get isClosed(): boolean {
    return this.roles.length === 0 && this.closedRoles.length > 0
  }

  can(action: Action): boolean {
    return this.grants.some((grant) => grant.action === action)
  }

  /**
   * The levels that the roles of the person are limited to, without the loans
   */
  get ownLevelIds(): string[] {
    const own = this.grants.filter(({ lentBy }) => lentBy === null)
    return own.flatMap(({ scope }) => (scope.kind === 'school' ? (scope.levelIds ?? []) : []))
  }

  /**
   * Keeps the pupils whom an action applies to, in a query on "people" or on a
   * column that refers to them.
   */
  pupils(action: Action, column = 'people.id') {
    return this.filter(
      column,
      this.of(action).map((grant) => pupilsOf(grant, this.day))
    )
  }

  /**
   * Keeps the classes and groups whose pupils can be listed, in a query on
   * "groups".
   */
  groups(action: Action, everyYear = false) {
    const fragments = this.of(action).map((grant) => groupsOf(grant, this.day, everyYear))
    return this.filter(
      'groups.id',
      fragments.filter((fragment) => fragment !== null)
    )
  }

  /**
   * Tells why an action is allowed on a pupil, or null when it is not. A right
   * of the person comes before a right that was lent to them. A change gives its
   * transaction, which already holds a connection.
   */
  async explain(
    action: Action,
    pupilId: string,
    client: QueryClientContract = this.client
  ): Promise<Grant | null> {
    const grants = this.of(action)
    return this.firstThatCovers(grants, pupilId, client, (grant) => pupilsOf(grant, this.day))
  }

  /**
   * Tells why the pupils of a class or group can be listed, or null.
   */
  async explainGroup(
    action: Action,
    groupId: string,
    everyYear = false,
    client: QueryClientContract = this.client
  ): Promise<Grant | null> {
    return this.firstThatCovers(this.of(action), groupId, client, (grant) =>
      groupsOf(grant, this.day, everyYear)
    )
  }

  /**
   * Tells which rights show these pupils. A lent right only counts for those
   * that the own rights of the person do not show.
   */
  async explainAll(
    action: Action,
    pupilIds: string[],
    client: QueryClientContract = this.client
  ): Promise<Grant[]> {
    const grants = await this.explainEach(action, pupilIds, client)
    return [...new Set(grants.values())]
  }

  /**
   * Same answer as "explain", for many pupils at once. A pupil out of reach is
   * missing. "keep" leaves out some of the rights.
   */
  async explainEach(
    action: Action,
    pupilIds: string[],
    client: QueryClientContract = this.client,
    keep: (grant: Grant) => boolean = () => true
  ): Promise<Map<string, Grant>> {
    const found = new Map<string, Grant>()
    const left = new Set(pupilIds)
    for (const grant of this.of(action).filter(keep)) {
      if (left.size === 0) break
      const { sql, bindings } = pupilsOf(grant, this.day)
      const { rows } = await client.rawQuery(
        `select distinct pupil_id from (${sql}) shown where pupil_id = any(?)`,
        [...bindings, [...left]] as any
      )
      for (const { pupil_id: id } of rows) {
        found.set(id, grant)
        left.delete(id)
      }
    }
    return found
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
    client: QueryClientContract,
    listOf: (grant: Grant) => Fragment | null
  ): Promise<Grant | null> {
    for (const grant of grants) {
      const list = listOf(grant)
      if (!list) continue
      const { rows } = await client.rawQuery(`select ?::uuid in (${list.sql}) as covered`, [
        id,
        ...list.bindings,
      ] as any)
      if (rows[0].covered) return grant
    }
    return null
  }
}

const LOANS = `
  select d.lender_id, array_agg(distinct a.action) as actions
  from delegations d
  join delegation_actions a on a.delegation_id = d.id
  join accounts on accounts.person_id = d.lender_id and accounts.status = 'active'
  where d.borrower_id = :person and d.revoked_at is null and :day between d.starts_on and d.ends_on
  group by d.lender_id
`

/**
 * A class of the current year has this head teacher on the day
 */
async function isHeadTeacher(personId: string, day: string, client: QueryClientContract) {
  const { sql, bindings } = groupsOf(headTeacherGrants(personId)[0], day)!
  const { rows } = await client.rawQuery(`${sql} limit 1`, bindings as any)
  return rows.length > 0
}

/**
 * A person has a full access to a child on the day
 */
async function hasChild(personId: string, day: string, client: QueryClientContract) {
  const { sql, bindings } = pupilsOf(fullAccessGrants(personId)[0], day)
  const { rows } = await client.rawQuery(`${sql} limit 1`, bindings as any)
  return rows.length > 0
}

export default class RightsService {
  async load(
    personId: string,
    day: string,
    entry: Entry,
    client: QueryClientContract = db.connection()
  ): Promise<Rights> {
    const all = await rolesOf(personId, day, client)
    const open = await openRoles(entry, client)
    const held = all.filter(({ role }) => open.has(role))
    const closedRoles = all.map(({ role }) => role).filter((role) => !open.has(role))
    const enabled = await new RightSettings().enabled(client)
    const roles = held.map(({ role }) => role)
    const own = grantsOf(personId, held, enabled)
    if (roles.includes('teacher') && (await isHeadTeacher(personId, day, client)))
      own.push(...headTeacherGrants(personId, enabled))
    if (roles.includes('guardian') && (await hasChild(personId, day, client)))
      own.push(...fullAccessGrants(personId))
    const lent = held.some(isWork) ? await this.loansTo(personId, day, enabled, client) : []

    const strictestRoles = [...roles, ...closedRoles, ...lent.flatMap((loan) => loan.roles)]
    const grants = [...own, ...lent.flatMap((loan) => loan.grants)]
    return new Rights(personId, day, entry, roles, closedRoles, strictestRoles, grants, client)
  }

  /**
   * Lists the rights that a person has through their work, without those lent to
   * them, nor those they have as a parent. Nobody lends what they do not see.
   */
  async workGrants(
    personId: string,
    day: string,
    entry: Entry,
    client: QueryClientContract = db.connection()
  ): Promise<Grant[]> {
    const open = await openRoles(entry, client)
    const all = await rolesOf(personId, day, client)
    const held = all.filter((one) => isWork(one) && open.has(one.role))
    return grantsOf(personId, held, await new RightSettings().enabled(client))
  }

  /**
   * Computes each loan from the links that the lender has on the day. The roles
   * behind it also count for the length of the session of the borrower. The way in
   * of the borrower decides, not the one of the lender.
   */
  private async loansTo(
    personId: string,
    day: string,
    enabled: Set<RightSetting>,
    client: QueryClientContract
  ) {
    const { rows } = await client.rawQuery(LOANS, { person: personId, day })
    const loans: { roles: Role[]; grants: Grant[] }[] = []
    for (const { lender_id: lender, actions } of rows) {
      const held = await rolesOf(lender, day, client)
      for (const role of held.filter(isWork)) {
        const grants = grantsOf(lender, [role], enabled)
          .filter(({ action }) => isLendable(action) && actions.includes(action))
          .map((grant) => ({ ...grant, lentBy: lender }))
        if (grants.length > 0) loans.push({ roles: [role.role], grants })
      }
    }
    return loans
  }
}
