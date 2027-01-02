import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { GADIA } from '#contracts/sign_in'
import RightSettings from '#services/right_settings'
import RightsService from '#services/rights_service'
import { createReferenceSchool } from '#tests/helpers/school'

const DAY = '2026-10-01'
const settings = new RightSettings()
const rights = new RightsService()

test.group('RightSettings', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('lets the teachers reach the guardians, or not', async ({ assert }) => {
    const { martin, paul, pupilOfMartin } = await createReferenceSchool()
    const covers = async (pupilId: string) => {
      const { explain } = await loadBound(martin.id)
      return (await explain('pupil.guardians', pupilId)) !== null
    }
    assert.isFalse(await covers(pupilOfMartin.id))
    await settings.set('teacher.pupil.guardians', true)
    assert.deepEqual(await settings.list(), [
      { key: 'teacher.pupil.guardians', isEnabled: true },
      { key: 'head_teacher.photo.change', isEnabled: false },
    ])
    assert.isTrue(await covers(pupilOfMartin.id))
    assert.isFalse(await covers(paul.id))
    await settings.set('teacher.pupil.guardians', false)
    assert.isFalse(await covers(pupilOfMartin.id))
  })

  test('ignores what the code does not know', async ({ assert }) => {
    const { martin } = await createReferenceSchool()
    const row = { is_enabled: true, updated_at: new Date() }
    await db.table('right_settings').multiInsert([
      { ...row, key: 'teacher.pupil.record' },
      { ...row, key: 'guardian.pupil.guardians' },
    ])
    const loaded = await rights.load(martin.id, DAY, GADIA)
    assert.isFalse(loaded.can('pupil.guardians'))
    assert.deepEqual(await settings.list(), [
      { key: 'teacher.pupil.guardians', isEnabled: false },
      { key: 'head_teacher.photo.change', isEnabled: false },
    ])
  })
})

async function loadBound(personId: string) {
  const loaded = await rights.load(personId, DAY, GADIA)
  return { explain: loaded.explain.bind(loaded) }
}
