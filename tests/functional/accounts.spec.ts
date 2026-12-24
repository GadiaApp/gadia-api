import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Enrolment from '#models/enrolment'
import Level from '#models/level'
import SecurityEvent from '#models/security_event'
import StaffRole from '#models/staff_role'
import DelegationService from '#services/delegation_service'
import { PASSWORD } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { breakLog, listAccesses, listKinds } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createStaff, signInAs } from '#tests/helpers/signed_in'

const NEW_PASSWORD = 'vent calme orange 31'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  return {
    ...school,
    admin: await signInStaff(client, 'admin'),
    manager: await signInStaff(client, 'management'),
    cpe: await signInStaff(client, 'school_life', [school.classB.levelId!]),
  }
}

async function ask(browser: TestBrowser, ...people: { id: string }[]) {
  const personIds = people.map(({ id }) => id)
  const response = await browser.send('POST', '/api/accounts/codes', { personIds })
  const { data, error } = response.body()
  return error ? error.code : data
}

/**
 * Tells what each one gets for a code: "done", or the refusal
 */
async function tryCode(browser: TestBrowser, person: { id: string }) {
  const result = await ask(browser, person)
  return typeof result === 'string' ? result : 'done'
}

test.group('Accounts | codes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('open the account of the person', async ({ client, assert }) => {
    const { manager, lea, remi } = await setup(client)
    const sheets = await ask(manager.browser, remi, lea)
    assert.deepEqual(
      sheets.map(({ firstName, login, classes }: any) => ({ firstName, login, classes })),
      [
        { firstName: 'Léa', login: 'lea.martin', classes: ['2de B'] },
        { firstName: 'Rémi', login: 'remi.roussel', classes: ['2de B'] },
      ]
    )
    const { login, code } = sheets[0]
    const browser = new TestBrowser(client)
    const body = { login, code, password: NEW_PASSWORD }
    const response = await browser.send('POST', '/api/auth/activation', body)
    assert.equal(response.status(), 200)
    const session = await browser.send('GET', '/api/auth/session')
    assert.equal(session.status(), 200)
  })

  test('are shown once, and written nowhere', async ({ client, assert }) => {
    const { manager, lea } = await setup(client)
    const [{ code }] = await ask(manager.browser, lea)
    const plain = code.replaceAll('-', '')
    const tables = ['security_events', 'data_accesses', 'activation_codes', 'accounts']
    for (const table of tables) {
      const text = JSON.stringify(await db.from(table)).toUpperCase()
      assert.isFalse(text.includes(code) || text.includes(plain), table)
    }
    const shown = await manager.browser.send('GET', `/api/people/${lea.id}`)
    assert.notInclude(shown.text(), code)
  })

  test('replace the former one, without a second account', async ({ client, assert }) => {
    const { manager, lea } = await setup(client)
    const [first] = await ask(manager.browser, lea, lea)
    const [second] = await ask(manager.browser, lea)
    assert.equal(first.login, second.login)
    assert.notEqual(first.code, second.code)
    const isValid = async ({ login, code }: typeof first) => {
      const url = '/api/auth/activation/check'
      const response = await new TestBrowser(client).send('POST', url, { login, code })
      return response.status() === 200
    }
    assert.isFalse(await isValid(first))
    assert.isTrue(await isValid(second))
  })

  test('of the staff are left to the administrator', async ({ client, assert }) => {
    const { admin, manager, cpe, martin, substitute, remi, lea } = await setup(client)
    const personIds = [lea.id, martin.id]
    const refused = await cpe.browser.send('POST', '/api/accounts/codes', { personIds })
    assert.equal(refused.body().error.personId, martin.id)
    assert.equal(await tryCode(cpe.browser, martin), 'E_STAFF_ACCOUNT')
    assert.equal(await tryCode(manager.browser, martin), 'E_STAFF_ACCOUNT')
    assert.equal(await tryCode(admin.browser, martin), 'done')
    assert.equal(await tryCode(manager.browser, substitute), 'E_PERSON_NOT_FOUND')
    assert.equal(await tryCode(admin.browser, substitute), 'done')
    assert.equal(await tryCode(admin.browser, manager.person), 'done')

    assert.equal(await tryCode(cpe.browser, remi), 'done')
    await StaffRole.create({ personId: remi.id, role: 'school_life', startsOn: '2026-11-01' })
    assert.equal(await tryCode(cpe.browser, remi), 'E_STAFF_ACCOUNT')
  })

  test('of a former member of the staff are those of a family', async ({ client, assert }) => {
    const { manager, remi } = await setup(client)
    const dates = { startsOn: '2026-09-01', endsOn: '2026-09-30' }
    await StaffRole.create({ personId: remi.id, role: 'admin', ...dates })
    assert.equal(await tryCode(manager.browser, remi), 'done')
  })

  test('need every pupil of the account', async ({ client, assert }) => {
    const { manager, cpe, marc, paul, lea, remi } = await setup(client)
    assert.equal(await tryCode(cpe.browser, marc), 'E_OUT_OF_SCOPE')
    assert.equal(await tryCode(cpe.browser, paul), 'E_PERSON_NOT_FOUND')
    assert.equal(await tryCode(cpe.browser, lea), 'done')
    assert.equal(await tryCode(manager.browser, marc), 'done')

    assert.equal(await tryCode(cpe.browser, remi), 'done')
    const later = await addGuardian(remi, paul, 'follow', { startsOn: '2026-12-01' })
    assert.equal(await tryCode(cpe.browser, remi), 'E_OUT_OF_SCOPE')
    await later.merge({ access: 'none' }).save()
    assert.equal(await tryCode(cpe.browser, remi), 'done')
  })

  test('are refused for oneself and for the family', async ({ client, assert }) => {
    const { admin, manager, paul, lea, marc, remi } = await setup(client)
    assert.equal(await tryCode(admin.browser, admin.person), 'E_OWN_FAMILY')
    await addGuardian(manager.person, paul, 'none', { endsOn: '2026-09-15' })
    await addGuardian(admin.person, paul)
    for (const person of [paul, lea, marc]) {
      assert.equal(await tryCode(manager.browser, person), 'E_OWN_FAMILY')
      assert.equal(await tryCode(admin.browser, person), 'E_OWN_FAMILY')
    }
    assert.equal(await tryCode(admin.browser, manager.person), 'E_OWN_FAMILY')
    assert.equal(await tryCode(manager.browser, remi), 'done')
  })

  test('follow the same rules with a lent right', async ({ client, assert }) => {
    const { manager, admin, martin, substitute, remi, marc } = await setup(client)
    const empty = await Level.create({ name: 'Terminale', position: 3 })
    const colleague = await createStaff('school_life', [empty.id])
    const browser = await signInAs(client, colleague.id)
    assert.equal(await tryCode(browser, remi), 'E_PERSON_NOT_FOUND')
    for (const lender of [admin.person, manager.person]) {
      await new DelegationService().lend({
        lenderId: lender.id,
        borrowerId: colleague.id,
        actions: ['family_account.manage'],
        from: '2026-10-01',
        until: '2026-10-02',
        source: null,
      })
    }
    assert.equal(await tryCode(browser, remi), 'done')
    assert.equal(await tryCode(browser, marc), 'done')
    assert.equal(await tryCode(browser, martin), 'E_STAFF_ACCOUNT')
    assert.equal(await tryCode(browser, substitute), 'E_PERSON_NOT_FOUND')
  })

  test('still help the family of a pupil who left', async ({ client, assert }) => {
    const { manager, remi, pupilOfMartin } = await setup(client)
    await Enrolment.query().where('pupilId', pupilOfMartin.id).update({ endsOn: '2026-09-20' })
    assert.equal(await tryCode(manager.browser, remi), 'done')
    assert.equal(await tryCode(manager.browser, pupilOfMartin), 'done')
  })

  test('are given to all of a list, or to nobody', async ({ client, assert }) => {
    const { cpe, lea, remi, paul } = await setup(client)
    const before = await db.from('accounts').count('* as total')
    for (const refused of [paul, { id: randomUUID() }]) {
      assert.equal(await ask(cpe.browser, lea, refused, remi), 'E_PERSON_NOT_FOUND')
    }
    assert.deepEqual(await db.from('accounts').count('* as total'), before)
    assert.isEmpty(await db.from('activation_codes'))
    assert.notInclude(await listKinds(), 'code_issued')

    const lines = await listAccesses()
    assert.isTrue(lines.every(({ isRefused }) => isRefused))
    assert.include(
      lines.map(({ targetId }) => targetId),
      paul.id
    )
  })

  test('are limited to 200 people', async ({ client, assert }) => {
    const { manager } = await setup(client)
    const send = async (count: number) => {
      const personIds = Array.from({ length: count }, () => randomUUID())
      const response = await manager.browser.send('POST', '/api/accounts/codes', { personIds })
      return response.status()
    }
    assert.deepEqual([await send(0), await send(200), await send(201)], [422, 404, 422])
  })

  test('name their author, and are not given without the log', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { manager, lea, remi } = await setup(client)
    await ask(manager.browser, lea)
    const event = await SecurityEvent.query().where('kind', 'code_issued').firstOrFail()
    assert.equal(event.personId, lea.id)
    assert.equal(event.actorId, manager.person.id)
    assert.isNotNull(event.address)

    await breakLog('data_accesses', cleanup)
    assert.notEqual(await tryCode(manager.browser, remi), 'done')
    assert.lengthOf(await db.from('activation_codes'), 1)
  })
})

test.group('Accounts | disabled', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  const change = async (browser: TestBrowser, person: { id: string }, action: string) => {
    const response = await browser.send('POST', `/api/people/${person.id}/account/${action}`)
    return response.body().error?.code ?? 'done'
  }

  test('close everything until they are enabled', async ({ client, assert }) => {
    const { manager, lea } = await setup(client)
    const browser = await signInAs(client, lea.id)
    const [{ login, code }] = await ask(manager.browser, lea)
    const isIn = async () => {
      const response = await browser.send('GET', '/api/auth/session')
      return response.status() === 200
    }
    const signIn = async () => {
      const body = { login, password: PASSWORD }
      const response = await new TestBrowser(client).send('POST', '/api/auth/login', body)
      return response.status()
    }
    assert.isTrue(await isIn())
    const tablet = new TestBrowser(client)
    await tablet.send('POST', '/api/auth/login', { login, password: PASSWORD })

    assert.equal(await change(manager.browser, lea, 'disable'), 'done')
    assert.isFalse(await isIn())
    assert.notEqual(await signIn(), 200)
    assert.isEmpty(await db.from('activation_codes'))
    assert.equal(await tryCode(manager.browser, lea), 'E_ACCOUNT_DISABLED')

    assert.equal(await change(manager.browser, lea, 'enable'), 'done')
    const unused = await tablet.send('GET', '/api/auth/session')
    assert.equal(unused.status(), 401)
    const check = await new TestBrowser(client).send('POST', '/api/auth/activation/check', {
      login,
      code,
    })
    assert.notEqual(check.status(), 200)
    assert.equal(await signIn(), 200)
  })

  test('come back as they were, and are logged once', async ({ client, assert }) => {
    const { manager, remi } = await setup(client)
    await ask(manager.browser, remi)
    const status = async () => {
      const account = await Account.findByOrFail('personId', remi.id)
      return account.status
    }
    await change(manager.browser, remi, 'disable')
    await change(manager.browser, remi, 'disable')
    assert.equal(await status(), 'disabled')
    await change(manager.browser, remi, 'enable')
    await change(manager.browser, remi, 'enable')
    assert.equal(await status(), 'pending')
    const kinds = await listKinds()
    const count = (kind: string) => kinds.filter((item) => item === kind).length
    assert.deepEqual([count('account_disabled'), count('account_enabled')], [1, 1])
  })

  test('follow the rules of the codes', async ({ client, assert }) => {
    const { admin, cpe, martin, marc, paul, lea } = await setup(client)
    await signInAs(client, martin.id)
    for (const action of ['disable', 'enable']) {
      assert.equal(await change(cpe.browser, martin, action), 'E_STAFF_ACCOUNT')
      assert.equal(await change(cpe.browser, marc, action), 'E_OUT_OF_SCOPE')
      assert.equal(await change(cpe.browser, paul, action), 'E_PERSON_NOT_FOUND')
      assert.equal(await change(cpe.browser, lea, action), 'E_ACCOUNT_NOT_FOUND')
      assert.equal(await change(admin.browser, admin.person, action), 'E_OWN_FAMILY')
      assert.equal(await change(admin.browser, martin, action), 'done')
    }
  })
})
