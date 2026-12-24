import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import AccountService from '#services/account_service'
import { createPerson } from '#tests/helpers/people'

const service = new AccountService()

async function createPeople(count: number, firstName = 'Paul') {
  const people = await Promise.all(Array.from({ length: count }, () => createPerson(firstName)))
  return people.map(({ id }) => id)
}

test.group('AccountService', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('numbers people with the same name', async ({ assert }) => {
    const [first, second, third] = await createPeople(3)
    const [anne] = await createPeople(1, 'Anne')
    const accounts = await service.create([first, anne, second])
    assert.deepEqual(
      accounts.map(({ personId, login, status }) => [personId, login, status]),
      [
        [first, 'paul.martin', 'pending'],
        [anne, 'anne.martin', 'pending'],
        [second, 'paul.martin2', 'pending'],
      ]
    )
    const [last] = await service.create([third])
    assert.equal(last.login, 'paul.martin3')
    assert.equal(
      await Account.query()
        .where('status', 'pending')
        .then((rows) => rows.length),
      4
    )
  })

  test('numbers people created at the same time', async ({ assert }) => {
    const ids = await createPeople(20)
    const accounts = await Promise.all(ids.map((id) => service.create([id])))
    const logins = new Set(accounts.map(([{ login }]) => login))
    assert.lengthOf([...logins], 20)
  })

  test('does not mix a name with a longer one', async ({ assert }) => {
    const { id: longer } = await createPerson('Paul', 'Martinez')
    const { id: shorter } = await createPerson('Paul', 'Martin')
    await service.create([longer])
    const [account] = await service.create([shorter])
    assert.equal(account.login, 'paul.martin')
  })

  test('keeps the number of a disabled account', async ({ assert }) => {
    const [first, second, third] = await createPeople(3)
    const [, disabled] = await service.create([first, second])
    await disabled.merge({ status: 'disabled' }).save()
    const [account] = await service.create([third])
    assert.equal(account.login, 'paul.martin3')
  })

  test('creates all the accounts or none', async ({ assert }) => {
    const [first, second] = await createPeople(2)
    await service.create([first])
    await assert.rejects(() => service.create([second, first]), /already has an account/)
    await assert.rejects(() => service.create([second, second]), /already has an account/)
    await assert.rejects(() => service.create([second, randomUUID()]), /does not exist/)
    assert.lengthOf(await Account.all(), 1)
    assert.deepEqual(await service.create([]), [])
  })

  test('keeps the login when the name changes', async ({ assert }) => {
    const person = await createPerson()
    const [account] = await service.create([person.id])
    await person.merge({ usageName: 'Bernard' }).save()
    await account.refresh()
    assert.equal(account.login, 'paul.martin')
  })
})
