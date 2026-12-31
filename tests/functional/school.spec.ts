import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import StoredFile from '#models/stored_file'
import FileService from '#services/file_service'
import { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { breakLog, listAccesses, listEvents } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const MEGABYTE = 1024 * 1024
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const JPEG = Buffer.from('ffd8ffe000104a464946', 'hex')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')
const LOGO = '/api/school/logo'
const NO_CONTACT = { phone: null, hours: null }

async function readSchool(client: ApiClient) {
  const response = await new TestBrowser(client).send('GET', '/api/school')
  response.assertStatus(200)
  return response.body().data
}

const upload = (browser: TestBrowser, content: Buffer, name = 'logo.png') =>
  browser.upload('PUT', LOGO, 'logo', content, name)

test.group('School', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('has no name nor logo at first, and needs no session', async ({ client, assert }) => {
    assert.deepEqual(await readSchool(client), {
      name: null,
      logo: null,
      canSendMail: false,
      contact: NO_CONTACT,
    })
  })

  test('is named by the management and the administrator', async ({ client, assert }) => {
    for (const role of ['management', 'admin'] as const) {
      const { person, browser } = await signInStaff(client, role)
      const name = `Lycée ${role}`
      const response = await browser.send('PUT', '/api/school', { name: `  ${name} ` })
      response.assertStatus(200)
      assert.deepEqual(await readSchool(client), {
        name,
        logo: null,
        canSendMail: false,
        contact: NO_CONTACT,
      })
      const events = await listEvents()
      assert.deepInclude(events, { kind: 'school_changed', personId: null, actorId: person.id })
    }
    const lines = await listAccesses()
    assert.deepEqual(
      lines.map(({ action, targetKind }) => ({ action, targetKind })),
      Array.from({ length: 2 }, () => ({ action: 'school.update', targetKind: 'setting' }))
    )
  })

  test('says how to reach its office, when it wants to', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const change = async (values: object) => {
      const response = await browser.send('PUT', '/api/school', { name: 'Lycée', ...values })
      response.assertStatus(200)
      const { contact } = await readSchool(client)
      return contact
    }
    const contact = { phone: '05 00 00 00 00', hours: 'Du lundi au vendredi, de 8 h à 17 h' }
    const all = { contactPhone: contact.phone, contactHours: contact.hours }
    assert.deepEqual(await change(all), contact)
    assert.deepEqual(await change({}), contact)
    assert.deepEqual(await change({ contactHours: null }), { ...contact, hours: null })
  })

  test('is not changed by the others', async ({ client, assert }) => {
    const { martin, marc, lea } = await createFamilies()
    const { browser: cpe } = await signInStaff(client, 'school_life')
    const browsers = [cpe]
    for (const { id } of [martin, marc, lea]) browsers.push(await signInAs(client, id))
    for (const browser of browsers) {
      const answers = [
        await browser.send('PUT', '/api/school', { name: 'Autre' }),
        await upload(browser, PNG),
        await browser.send('DELETE', LOGO),
      ]
      for (const answer of answers) assert.equal(answer.body().error.code, 'E_RIGHT_MISSING')
    }
    assert.deepEqual(await readSchool(client), {
      name: null,
      logo: null,
      canSendMail: false,
      contact: NO_CONTACT,
    })
    assert.isEmpty(await StoredFile.all())
  })

  test('refuses an empty or endless name', async ({ client }) => {
    const { browser } = await signInStaff(client, 'admin')
    for (const name of ['', '  ', 'a'.repeat(101), 'Lycée\u0000', 3]) {
      const response = await browser.send('PUT', '/api/school', { name })
      response.assertStatus(422)
    }
  })

  test('shows its logo to everybody, for a long time', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const images = [
      ['image/png', PNG],
      ['image/jpeg', JPEG],
      ['image/webp', WEBP],
    ] as const
    for (const [type, content] of images) {
      const response = await upload(browser, content, 'x.txt')
      response.assertStatus(200)
      const { logo } = await readSchool(client)
      const image = await new TestBrowser(client).send('GET', logo)
      image.assertStatus(200)
      image.assertHeader('content-type', type)
      image.assertHeader('x-content-type-options', 'nosniff')
      image.assertHeader('cache-control', 'public, max-age=31536000, immutable')
      assert.include(image.header('content-security-policy')!, "default-src 'none'")
      assert.isTrue(content.equals(image.body()))
    }
  })

  test('refuses what is not a small image', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const refused = [
      [SVG, 'E_IMAGE_KIND'],
      [Buffer.from('<html><script>1</script></html>'), 'E_IMAGE_KIND'],
      [Buffer.alloc(0), 'E_IMAGE_KIND'],
      [Buffer.concat([PNG, Buffer.alloc(MEGABYTE)]), 'E_IMAGE_SIZE'],
      [Buffer.concat([PNG, Buffer.alloc(3 * MEGABYTE)]), 'E_IMAGE_SIZE'],
    ] as const
    for (const [content, code] of refused) {
      const response = await upload(browser, content)
      response.assertStatus(422)
      assert.equal(response.body().error.code, code)
    }
    const missing = await browser.send('PUT', LOGO, {})
    missing.assertStatus(422)
    assert.isEmpty(await StoredFile.all())

    const largest = await upload(browser, Buffer.concat([PNG, Buffer.alloc(MEGABYTE - PNG.length)]))
    largest.assertStatus(200)
  })

  test('stops reading an endless image', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const response = await upload(browser, Buffer.concat([PNG, Buffer.alloc(21 * MEGABYTE)]))
    response.assertStatus(413)
    assert.isEmpty(await StoredFile.all())
  })

  test('shows no other file, nor a former logo', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    await browser.send('PUT', '/api/school', { name: 'Lycée' })
    await upload(browser, PNG)
    const first = await readSchool(client)
    const secret = await new FileService().store(PNG, { name: 'x', contentType: 'image/png' })
    const statusOf = async (url: string) => {
      const response = await new TestBrowser(client).send('GET', url)
      return response.status()
    }
    assert.equal(await statusOf(`${LOGO}/${secret.id}`), 404)
    assert.equal(await statusOf(`${LOGO}/invented`), 404)

    await upload(browser, JPEG)
    const second = await readSchool(client)
    assert.notEqual(second.logo, first.logo)
    assert.equal(await statusOf(first.logo), 404)
    assert.equal(await statusOf(second.logo), 200)

    await browser.send('DELETE', LOGO)
    assert.equal(await statusOf(second.logo), 404)
    assert.deepEqual(await readSchool(client), {
      name: 'Lycée',
      logo: null,
      canSendMail: false,
      contact: NO_CONTACT,
    })
    const kept = await StoredFile.query().whereNull('deletedAt')
    assert.deepEqual(
      kept.map(({ id }) => id),
      [secret.id]
    )
    const again = await browser.send('DELETE', LOGO)
    again.assertStatus(200)
  })

  test('changes with its log, or not at all', async ({ client, assert, cleanup }) => {
    const { browser } = await signInStaff(client, 'management')
    await browser.send('PUT', '/api/school', { name: 'Avant' })
    await upload(browser, PNG)
    const before = await readSchool(client)
    await breakLog('security_events', cleanup)
    for (const answer of [
      await browser.send('PUT', '/api/school', { name: 'Après' }),
      await upload(browser, JPEG),
      await browser.send('DELETE', LOGO),
    ]) {
      answer.assertStatus(500)
    }
    assert.deepEqual(await readSchool(client), before)
    const image = await new TestBrowser(client).send('GET', before.logo)
    image.assertStatus(200)
    assert.lengthOf(await StoredFile.all(), 1)
  })

  test('keeps one logo when two are sent at once', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const answers = await Promise.all([PNG, JPEG, WEBP].map((image) => upload(browser, image)))
    for (const answer of answers) answer.assertStatus(200)
    const kept = await StoredFile.query().whereNull('deletedAt')
    assert.lengthOf(kept, 1)
    const { logo } = await readSchool(client)
    assert.include(logo, kept[0].id)
  })
})
