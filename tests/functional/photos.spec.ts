import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import HeadTeacher from '#models/head_teacher'
import Photo from '#models/photo'
import StoredFile from '#models/stored_file'
import { purgePhotos } from '#services/photos/photo_purge'
import RightSettings from '#services/right_settings'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { makePhoto } from '#tests/helpers/photos'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

async function send(browser: TestBrowser, id: string, content = makePhoto()) {
  const url = `/api/people/${id}/photo`
  const response = await browser.upload('PUT', url, 'photo', content, 'a.jpg')
  return (response.body().error?.code ?? null) as string | null
}

const shown = (photo: string) => Buffer.from(photo.split(',')[1], 'base64')

test.group('Photos', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are shown to the teachers of a class, without what they hide', async ({
    client,
    assert,
  }) => {
    const { martin, lea, paul, classB, classOfPaul } = await createFamilies()
    const manager = await signInStaff(client, 'management')
    assert.isNull(await send(manager.browser, lea.id, makePhoto({ said: 'GPS 44.83' })))
    assert.isNull(await send(manager.browser, paul.id))

    const teacher = await signInAs(client, martin.id)
    const { pupils } = await dataOf(teacher, 'GET', `/api/groups/${classB.id}/photos`)
    assert.deepEqual(
      pupils.map(({ firstName, photo }: any) => [firstName, photo !== null]),
      [
        ['Léa', true],
        ['Nina', false],
      ]
    )
    assert.isTrue(shown(pupils[0].photo).equals(makePhoto()))
    const other = `/api/groups/${classOfPaul.id}/photos`
    assert.equal(await codeOf(teacher, 'GET', other), 'E_GROUP_NOT_FOUND')
    const ofPaul = `/api/pupils/${paul.id}/photo`
    assert.equal(await codeOf(teacher, 'GET', ofPaul), 'E_PUPIL_NOT_FOUND')
    const ofLea = await dataOf(teacher, 'GET', `/api/pupils/${lea.id}/photo`)
    assert.containsSubset(ofLea, { canChange: false, isAllowed: null })
  })

  test('are closed to the families and to the pupils', async ({ client, assert }) => {
    const { marc, lea, classB } = await createFamilies()
    for (const { id } of [marc, lea]) {
      const browser = await signInAs(client, id)
      for (const url of [`/api/groups/${classB.id}/photos`, `/api/pupils/${lea.id}/photo`])
        assert.equal(await codeOf(browser, 'GET', url), 'E_RIGHT_MISSING')
      assert.equal(await send(browser, lea.id), 'E_RIGHT_MISSING')
    }
  })

  test('only accept a small photo of the right size', async ({ client, assert }) => {
    const { lea } = await createFamilies()
    const { browser } = await signInStaff(client, 'management')
    assert.equal(await send(browser, lea.id, Buffer.from('<svg></svg>')), 'E_PHOTO_KIND')
    assert.equal(await send(browser, lea.id, makePhoto({ width: 4000 })), 'E_PHOTO_KIND')
    assert.equal(await send(browser, lea.id, Buffer.alloc(201 * 1024)), 'E_PHOTO_SIZE')
    assert.isEmpty(await Photo.all())
  })

  test('take the place of the former one', async ({ client, assert }) => {
    const { lea } = await createFamilies()
    const { browser } = await signInStaff(client, 'school_life')
    await send(browser, lea.id)
    await send(browser, lea.id)
    const photos = await Photo.all()
    assert.lengthOf(photos, 1)
    const files = await StoredFile.query().whereNull('deletedAt')
    assert.deepEqual(
      files.map(({ id }) => id),
      [photos[0].fileId]
    )
    assert.isNull(await codeOf(browser, 'DELETE', `/api/people/${lea.id}/photo`))
    assert.isEmpty(await Photo.all())
  })

  test('disappear once a guardian refuses, until they agree', async ({ client, assert }) => {
    const { marc, remi, lea } = await createFamilies()
    await addGuardian(remi, lea, 'follow')
    const manager = await signInStaff(client, 'management')
    await send(manager.browser, lea.id)
    const url = `/api/family/pupils/${lea.id}/photo`
    const follower = await signInAs(client, remi.id)
    assert.equal(await codeOf(follower, 'PUT', url, { isAllowed: false }), 'E_PERSON_NOT_FOUND')

    const father = await signInAs(client, marc.id)
    assert.deepEqual(await dataOf(father, 'GET', url), { isAllowed: true, hasPhoto: true })
    assert.isNull(await codeOf(father, 'PUT', url, { isAllowed: false }))
    assert.deepEqual(await dataOf(father, 'GET', url), { isAllowed: false, hasPhoto: false })
    assert.isEmpty(await Photo.all())
    assert.equal(await send(manager.browser, lea.id), 'E_PHOTO_NOT_ALLOWED')

    const permission = { pupilIds: [lea.id], isAllowed: true }
    assert.isNull(await codeOf(manager.browser, 'PUT', '/api/photos/permissions', permission))
    assert.isNull(await send(manager.browser, lea.id))
  })

  test('are changed by the head teacher once the school agrees', async ({ client, assert }) => {
    const { martin, pupilOfMartin, paul, classB } = await createFamilies()
    const head = { groupId: classB.id, teacherId: martin.id, startsOn: '2026-09-01' }
    await HeadTeacher.create(head)
    assert.equal(await send(await signInAs(client, martin.id), pupilOfMartin.id), 'E_RIGHT_MISSING')
    await new RightSettings().set('head_teacher.photo.change', true)
    const browser = await signInAs(client, martin.id)
    assert.isNull(await send(browser, pupilOfMartin.id))
    assert.equal(await send(browser, paul.id), 'E_PERSON_NOT_FOUND')
    assert.equal(await send(browser, martin.id), 'E_PERSON_NOT_FOUND')
  })

  test('of the staff are only changed by the management', async ({ client, assert }) => {
    const { martin, marc } = await createFamilies()
    const cpe = await signInStaff(client, 'school_life')
    const manager = await signInStaff(client, 'management')
    assert.equal(await send(cpe.browser, martin.id), 'E_PERSON_NOT_FOUND')
    assert.isNull(await send(manager.browser, martin.id))
    assert.equal(await send(manager.browser, marc.id), 'E_PERSON_NOT_FOUND')
  })

  test('find their owner from the name of the files', async ({ client, assert }) => {
    const { lea } = await createFamilies()
    const { browser } = await signInStaff(client, 'management')
    const match = (kind: string, names: string[]) =>
      dataOf(browser, 'POST', '/api/photos/matches', { kind, rule: 'name', names })
    const pupils = await match('pupils', ['MARTIN_Lea.jpg', 'PETIT Hugo.jpg'])
    assert.containsSubset(pupils.matches, [
      { doubt: null, person: { id: lea.id, className: '2de B' } },
      { doubt: 'unknown', person: null },
    ])
    assert.sameMembers(
      pupils.withoutPhoto.map(({ firstName }: any) => firstName),
      ['Paul', 'Nina', 'Oscar']
    )
    const teachers = await match('teachers', ['MARTIN Claire.jpg', 'MARTIN Marc.jpg'])
    assert.deepEqual(
      teachers.matches.map(({ doubt }: any) => doubt),
      [null, 'unknown']
    )
    const cpe = await signInStaff(client, 'school_life')
    const code = await codeOf(cpe.browser, 'POST', '/api/photos/matches', {})
    assert.equal(code, 'E_RIGHT_MISSING')
  })

  test('go three months after the last year of a person', async ({ client, assert }) => {
    const { lea, martin } = await createFamilies()
    const { browser, person } = await signInStaff(client, 'management')
    for (const { id } of [lea, martin, person]) await send(browser, id)
    const purgeOn = (day: string) => purgePhotos(DateTime.fromISO(`${day}T10:00:00Z`))
    assert.equal(await purgeOn('2027-11-30'), 0)
    assert.equal(await purgeOn('2027-12-01'), 2)
    const [left] = await Photo.all()
    assert.equal(left.personId, person.id)
  })
})
