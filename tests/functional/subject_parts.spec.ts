import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { readTaught } from '#services/subject_parts'
import { findSubject } from '#tests/helpers/courses'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const REFUSED = 'E_PART_REFUSED'

/**
 * HLP is chosen once, and taught by two teachers
 */
async function setup(client: ApiClient) {
  const { browser } = await signInStaff(client, 'management')
  const [hlp, literature, philosophy, maths] = await Promise.all(
    ['HLP', 'HLP (lettres)', 'HLP (philosophie)', 'Maths'].map((name) => findSubject(name))
  )
  const split = (id: string, partIds: string[]) =>
    codeOf(browser, 'PUT', `/api/subjects/${id}/parts`, { partIds })
  const offer = (id: string) =>
    codeOf(browser, 'PATCH', `/api/subjects/${id}`, { isElective: true })
  const partsOf = async (id: string) => {
    const subjects = await dataOf(browser, 'GET', '/api/subjects')
    return subjects.filter((one: any) => one.wholeId === id).map((one: any) => one.name)
  }
  return { hlp, literature, philosophy, maths, split, offer, partsOf }
}

test.group('Parts of a subject', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are what its groups have courses for', async ({ client, assert }) => {
    const { hlp, literature, philosophy, maths, split, offer } = await setup(client)
    assert.isNull(await split(hlp.id, [literature.id, philosophy.id]))
    assert.isNull(await offer(hlp.id))
    const connection = db.connection()
    assert.deepEqual(await readTaught(hlp.id, connection), [literature.id, philosophy.id])
    assert.deepEqual(await readTaught(maths.id, connection), [maths.id])
  })

  test('can include the subject itself, next to another one', async ({ client, assert }) => {
    const { literature, maths, split, offer } = await setup(client)
    assert.isNull(await split(maths.id, [maths.id, literature.id]))
    assert.isNull(await offer(maths.id))
    const taught = await readTaught(maths.id, db.connection())
    assert.sameMembers(taught, [maths.id, literature.id])
  })

  test('become ordinary subjects once they are not named', async ({ client, assert }) => {
    const { hlp, literature, philosophy, split, partsOf } = await setup(client)
    await split(hlp.id, [literature.id, philosophy.id])
    assert.isNull(await split(hlp.id, [literature.id]))
    assert.deepEqual(await partsOf(hlp.id), ['HLP (lettres)'])
  })

  test('are never chosen alone, shared, nor split again', async ({ client, assert }) => {
    const { hlp, literature, philosophy, maths, split, offer } = await setup(client)
    await split(hlp.id, [literature.id])
    assert.equal(await offer(literature.id), REFUSED)
    assert.equal(await split(maths.id, [literature.id]), REFUSED)
    assert.equal(await split(maths.id, [hlp.id]), REFUSED)
    assert.equal(await split(literature.id, [philosophy.id]), REFUSED)
    await offer(maths.id)
    assert.equal(await split(hlp.id, [maths.id]), REFUSED)
  })
})
