import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Action, Grant } from '#contracts/rights'
import {
  OutOfScope,
  OwnFamily,
  PersonOutOfReach,
  PersonRefused,
  StaffAccount,
} from '#exceptions/management_exceptions'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import { type CodeRights, findLoan, findRoles } from '#services/code_issuers'
import FamilyService from '#services/family_service'
import type { Rights } from '#services/rights_service'
import { workersAmong } from '#services/role_service'

/**
 * What decides who can manage a person
 */
interface Situation {
  id: string

  /**
   * Only managed by the administrator: those who work at the school, and those
   * without any link, whose next one can be a role
   */
  isStaff: boolean

  /**
   * The person, if they are or were a pupil, and every pupil they were given
   */
  pupilIds: string[]

  /**
   * Those that their account shows, now or later
   */
  shownPupilIds: string[]
}

/**
 * Decides on which people the rights of a person apply, beyond the pupils. This
 * is the only place that tells whose account can be managed: whoever prints a
 * code can use the account.
 */
export default class PersonScope {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Allows to manage the accounts of all these people, or of none. Returns the
   * rights that allow it.
   */
  async forAccounts(ids: string[]): Promise<Grant[]> {
    const people = await this.lock(ids)
    await this.checkAccounts(people)
    return this.explain('family_account.manage', people)
  }

  /**
   * Gives the rights that were needed for each account, among those that
   * "forAccounts" returned.
   */
  async rightsBehind(ids: string[], used: Grant[]): Promise<Map<string, CodeRights>> {
    const { rights, trx } = this
    const { personId, day } = rights
    const hasLoans = used.some(({ lentBy }) => lentBy !== null)
    const own = await findRoles(personId, 'family_account.manage', day, trx)
    const overStaff = await findRoles(personId, 'staff.manage', day, trx)
    const behind = new Map<string, CodeRights>()
    for (const { id, isStaff, pupilIds } of await this.describe(ids)) {
      if (isStaff || !hasLoans) {
        const roleIds = isStaff ? overStaff : own
        behind.set(id, { usesOwnRight: true, delegationIds: [], roleIds })
        continue
      }
      const grants = await rights.explainAll('family_account.manage', pupilIds, trx)
      const usesOwnRight = grants.some(({ lentBy }) => lentBy === null)
      const delegationIds: string[] = []
      const roleIds = usesOwnRight ? [...own] : []
      for (const lender of new Set(grants.flatMap(({ lentBy }) => lentBy ?? []))) {
        delegationIds.push(await findLoan(lender, personId, day, trx))
        roleIds.push(...(await findRoles(lender, 'family_account.manage', day, trx)))
      }
      behind.set(id, { usesOwnRight, delegationIds, roleIds })
    }
    return behind
  }

  private async checkAccounts(people: Situation[]) {
    const reached = await this.reached('family_account.manage', people)
    const relatives = await this.relatives()
    for (const { id, isStaff, pupilIds, shownPupilIds } of people) {
      const isReached = pupilIds.some((pupilId) => reached.has(pupilId))
      if (!isReached && !(isStaff && this.isAdmin)) throw new PersonOutOfReach(id)
      if (relatives.has(id)) throw new OwnFamily(id)
      if (isStaff && !this.isAdmin) throw new StaffAccount(id)
      if (isStaff) continue
      if (!shownPupilIds.every((pupilId) => reached.has(pupilId))) throw new OutOfScope(id)
    }
  }

  /**
   * Allows to change the record of a pupil or of a guardian.
   */
  async forRecord(id: string): Promise<Grant[]> {
    return this.checkRecord(await this.lock([id]))
  }

  private async checkRecord(people: Situation[]) {
    const [{ id }] = people
    const grants = await this.explain('person.update', people, false)
    if (grants.length === 0) throw new PersonOutOfReach(id)
    await this.refuseFamily(id)
    return grants
  }

  /**
   * Allows to change the record of someone who only works at the school. The
   * school life and the management take care of those who are also guardians.
   */
  async forStaffRecord(id: string): Promise<Grant[]> {
    const [person] = await this.lock([id])
    return this.checkStaffRecord(person)
  }

  private async checkStaffRecord({ id, isStaff, pupilIds }: Situation) {
    if (!isStaff || pupilIds.length > 0) throw new PersonOutOfReach(id)
    await this.refuseFamily(id)
    return this.rights.of('staff.manage').slice(0, 1)
  }

  /**
   * Allows to add a guardian to a pupil. The person must be new, or already
   * shown by the search: the link would otherwise open the record of a
   * colleague to whoever creates it.
   */
  async forNewGuardian(pupilId: string, guardianId?: string): Promise<Grant[]> {
    if (!guardianId) return this.forGuardian(pupilId)

    const grants = await this.forGuardian(pupilId, guardianId)
    const people = await this.describe([guardianId])
    const reached = await this.reached('family_account.manage', people)
    const isKnown = reached.size > 0 || (people[0].isStaff && this.isAdmin)
    if (!isKnown) throw new PersonOutOfReach(guardianId)
    return grants
  }

  /**
   * Allows to change the link between a pupil and a guardian.
   */
  async forGuardian(pupilId: string, guardianId?: string): Promise<Grant[]> {
    const ids = guardianId ? [pupilId, guardianId] : [pupilId]
    await this.lock(ids)
    const grants = await this.rights.explainAll('person.update', [pupilId], this.trx)
    if (grants.length === 0) throw new PersonOutOfReach(pupilId)
    for (const id of ids) await this.refuseFamily(id)
    return grants
  }

  /**
   * Tells what each change would answer about this person, or null when it is
   * allowed. Nothing is locked: the change checks again.
   */
  async blockedOn(id: string) {
    const people = await this.describe([id])
    return {
      account: await this.refusalOf('family_account.manage', () => this.checkAccounts(people)),
      record: await this.refusalOf('person.update', () => this.checkRecord(people)),
      staffRecord: await this.refusalOf('staff.manage', () => this.checkStaffRecord(people[0])),
      roles: await this.refusalOf('staff.manage', () => this.forRoles(id)),
    }
  }

  private async refusalOf(action: Action, check: () => Promise<unknown>) {
    if (!this.rights.can(action)) return 'E_RIGHT_MISSING'
    try {
      await check()
      return null
    } catch (error) {
      if (error instanceof PersonRefused) return error.code!
      throw error
    }
  }

  /**
   * Tells which rights show a person, and those that also show how to reach
   * them.
   */
  async forReading(id: string) {
    const people = await this.describe([id])
    const [person] = people
    const grants = person ? await this.explain('family_account.manage', people) : []
    if (grants.length === 0) throw new PersonOutOfReach(id)

    const relatives = await this.relatives()
    if (relatives.has(id)) return { grants, record: [] }
    const isOnlyStaff = person.isStaff && person.pupilIds.length === 0
    const record = isOnlyStaff
      ? this.rights.of('staff.manage').slice(0, 1)
      : await this.explain('person.update', people, false)
    return { grants, record }
  }

  /**
   * Allows to change the roles of a person. An administrator can take a role,
   * which the management sees, but a colleague decides for their family: a role
   * asks for a new password, and its end closes the sessions.
   */
  async forRoles(id: string): Promise<Grant[]> {
    if (id !== this.rights.personId) await this.refuseFamily(id)
    return this.rights.of('staff.manage')
  }

  /**
   * Allows to give pupils to these people for the first time, which makes their
   * password useless: the account must not show a pupil out of reach.
   */
  async forNewTeachers(ids: string[]) {
    const people = await this.describe(ids)
    const reached = await this.reached('family_account.manage', people)
    for (const { id, shownPupilIds } of people) {
      if (!shownPupilIds.every((pupilId) => reached.has(pupilId))) throw new OutOfScope(id)
    }
  }

  /**
   * Refuses to act on oneself or on one's own family.
   */
  async refuseFamily(id: string) {
    const relatives = await this.relatives()
    if (relatives.has(id)) throw new OwnFamily(id)
  }

  private get isAdmin() {
    return this.rights.can('staff.manage')
  }

  private async relatives() {
    const { personId } = this.rights
    const relatives = await new FamilyService(this.trx).relativesOf(personId)
    return relatives.add(personId)
  }

  private async explain(action: Action, people: Situation[], withStaff = true): Promise<Grant[]> {
    const pupilIds = people.flatMap((person) => person.pupilIds)
    const grants = await this.rights.explainAll(action, pupilIds, this.trx)
    const hasStaff = withStaff && people.some(({ isStaff }) => isStaff)
    return hasStaff ? [...grants, ...this.rights.of('staff.manage').slice(0, 1)] : grants
  }

  private async reached(action: Action, people: Situation[]): Promise<Set<string>> {
    const pupilIds = people.flatMap((person) => person.pupilIds)
    const reached = await Person.query({ client: this.trx })
      .whereIn('id', pupilIds)
      .where(this.rights.pupils(action))
      .select('id')
    return new Set(reached.map(({ id }) => id))
  }

  /**
   * Locks these people, so that nobody becomes a member of the staff before the
   * end of the change.
   */
  private async lock(ids: string[]): Promise<Situation[]> {
    await Person.query({ client: this.trx }).whereIn('id', ids).orderBy('id').forUpdate()
    const people = await this.describe(ids)
    const missing = ids.find((id) => !people.some((person) => person.id === id))
    if (missing) throw new PersonOutOfReach(missing)
    return people
  }

  private async describe(ids: string[]): Promise<Situation[]> {
    const { trx: client, rights } = this
    const people = await Person.query({ client }).whereIn('id', ids).select('id')
    const enrolments = await Enrolment.query({ client }).whereIn('pupilId', ids)
    const wards = await Guardianship.query({ client }).whereIn('guardianId', ids)
    const workers = await workersAmong(ids, rights.day, client)

    return people.map(({ id }) => {
      const own = enrolments.some(({ pupilId }) => pupilId === id) ? [id] : []
      const links = wards.filter(({ guardianId }) => guardianId === id)
      const shown = links.filter(
        ({ access, endsOn }) => access !== 'none' && (endsOn === null || endsOn >= rights.day)
      )
      const pupilIds = [...own, ...links.map(({ pupilId }) => pupilId)]
      return {
        id,
        isStaff: workers.has(id) || pupilIds.length === 0,
        pupilIds,
        shownPupilIds: [...own, ...shown.map(({ pupilId }) => pupilId)],
      }
    })
  }
}
