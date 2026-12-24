import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { AccountExists, PersonNotFound } from '#exceptions/people_exceptions'
import Account from '#models/account'
import Person from '#models/person'
import { bulkInsert } from '#services/bulk_insert'
import { loginBase } from '#services/login_name'

/**
 * Any constant works, as long as nothing else uses it
 */
const LOGIN_LOCK = 4_711_001

export default class AccountService {
  /**
   * Creates one account per person, or none at all. They cannot be used before
   * the person chooses a password.
   */
  async create(personIds: string[], outer?: TransactionClientContract): Promise<Account[]> {
    if (new Set(personIds).size < personIds.length) throw new AccountExists()

    return (outer ?? db).transaction(async (trx: TransactionClientContract) => {
      await trx.rawQuery('select pg_advisory_xact_lock(?)', [LOGIN_LOCK])
      const people = await this.findPeople(personIds, trx)
      const nextLogin = await this.numberLogins(people.map(loginBase), trx)
      const rows = people.map((person) => ({
        id: randomUUID(),
        personId: person.id,
        login: nextLogin(loginBase(person)),
      }))
      await bulkInsert(Account, rows, trx)

      const accounts = await Account.query({ client: trx }).whereIn('personId', personIds)
      return this.inOrder(personIds, accounts, ({ personId }) => personId)
    })
  }

  private async findPeople(ids: string[], trx: TransactionClientContract) {
    const people = await Person.query({ client: trx }).whereIn('id', ids).preload('account')
    if (people.length < ids.length) throw new PersonNotFound()
    if (people.some(({ account }) => account)) throw new AccountExists()
    return this.inOrder(ids, people, ({ id }) => id)
  }

  /**
   * Returns a function that gives the next free login of a name. The number
   * follows the highest one: the login of a former person is never given again
   * while their account exists.
   */
  private async numberLogins(bases: string[], trx: TransactionClientContract) {
    const { rows } = await trx.rawQuery(
      `select regexp_replace(login, '[0-9]+$', '') as base,
              max(coalesce(substring(login from '[0-9]+$'), '1')::integer) as highest
       from accounts
       where regexp_replace(login, '[0-9]+$', '') = any(?)
       group by base`,
      [bases]
    )
    const numbers = new Map<string, number>(
      rows.map(({ base, highest }: { base: string; highest: number }) => [base, highest])
    )
    return (base: string) => {
      const number = (numbers.get(base) ?? 0) + 1
      numbers.set(base, number)
      return number === 1 ? base : `${base}${number}`
    }
  }

  private inOrder<Row>(ids: string[], rows: Row[], idOf: (row: Row) => string) {
    const byId = new Map(rows.map((row) => [idOf(row), row]))
    return ids.map((id) => byId.get(id)!)
  }
}
