import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { ANY_ENTRY, GADIA, SPACES } from '#contracts/sign_in'
import { describeElsewhere, openRoles } from '#services/sign_in_methods/space_methods'
import { createActive, outcome } from '#tests/helpers/accounts'
import { createProvider, linkAccount, openSpace } from '#tests/helpers/spaces'

test.group('Ways into the spaces', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('are the Gadia accounts at first', async ({ assert }) => {
    const { id: providerId } = await createProvider()
    assert.sameMembers([...(await openRoles(GADIA))], [...SPACES])
    assert.isEmpty([...(await openRoles({ kind: 'provider', providerId }))])
  })

  test('follow the choice of the school', async ({ assert }) => {
    const { id: providerId } = await createProvider()
    await openSpace('guardian', false, [providerId])
    await openSpace('pupil', false)
    const [direct, outside, any] = [
      await openRoles(GADIA),
      await openRoles({ kind: 'provider', providerId }),
      await openRoles(ANY_ENTRY),
    ]
    assert.isFalse(direct.has('guardian'))
    assert.deepEqual([...outside], ['guardian'])
    assert.isTrue(any.has('guardian'))
    assert.isFalse(any.has('pupil'))
  })

  test('leave out a provider that is off', async ({ assert }) => {
    const { id: providerId } = await createProvider({ isActive: false })
    await openSpace('teacher', false, [providerId])
    assert.isEmpty([...(await openRoles({ kind: 'provider', providerId }))])
    const any = await openRoles(ANY_ENTRY)
    assert.isFalse(any.has('teacher'))
    const [{ providers }] = await describeElsewhere(['teacher'])
    assert.isEmpty(providers)
  })

  test('always let the administrators use their Gadia account', async ({ assert }) => {
    await openSpace('admin', false)
    for (const entry of [GADIA, ANY_ENTRY]) {
      const open = await openRoles(entry)
      assert.isTrue(open.has('admin'))
    }
    const [{ isGadiaAllowed }] = await describeElsewhere(['admin'])
    assert.isTrue(isGadiaAllowed)
  })

  test('say how to get in', async ({ assert }) => {
    const { id, name } = await createProvider()
    await openSpace('guardian', false, [id])
    await openSpace('pupil', false, [], 'Ouverture lundi')
    assert.deepEqual(await describeElsewhere(['pupil', 'guardian']), [
      { role: 'pupil', isGadiaAllowed: false, providers: [], message: 'Ouverture lundi' },
      { role: 'guardian', isGadiaAllowed: false, providers: [{ id, name }], message: null },
    ])
  })

  test('never lead one person of a provider to two accounts', async ({ assert }) => {
    const { id } = await createProvider()
    const [one, other] = [await createActive('Paul'), await createActive('Alice')]
    await linkAccount(one.id, id, 'same')
    assert.equal(await outcome(linkAccount(other.id, id, 'same')), '23505')
  })
})
