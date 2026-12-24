/**
 * The frontend is replaced by tests/fixtures/public (see bin/test.ts).
 */
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'

test.group('Frontend', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('serves the application on {$self}')
    .with(['/', '/index.html', '/eleve/notes', '/eleve/notes?page=2', '/apiculture'])
    .run(async ({ client, assert }, url) => {
      const response = await client.get(url)
      response.assertStatus(200)
      response.assertHeader('cache-control', 'no-cache')
      assert.match(response.header('content-type')!, /^text\/html/)
      assert.include(response.text(), '<gadia-root>')
    })

  test('lets browsers keep files whose name changes with their content', async ({ client }) => {
    const hashed = await client.get('/main-ABCD1234.js')
    hashed.assertStatus(200)
    hashed.assertHeader('cache-control', 'public, max-age=31536000, immutable')

    const chunk = await client.get('/chunk-0qP-j4Sr.js')
    chunk.assertStatus(200)
    chunk.assertHeader('cache-control', 'public, max-age=31536000, immutable')

    const plain = await client.get('/robots.txt')
    plain.assertHeader('cache-control', 'no-cache')
    const picture = await client.get('/school-building.svg')
    picture.assertStatus(200)
    picture.assertHeader('cache-control', 'no-cache')
  })

  test('never confirms a page that a browser already holds: {$self}')
    .with(['/', '/index.html', '/eleve/notes'])
    .run(async ({ client, assert }, url) => {
      const first = await client.get(url)
      assert.isUndefined(first.header('etag'))
      assert.isUndefined(first.header('last-modified'))
    })

  test('confirms an unchanged file and answers HEAD requests', async ({ client }) => {
    const file = await client.get('/robots.txt')
    const again = await client.get('/robots.txt').header('If-None-Match', file.header('etag')!)
    again.assertStatus(304)

    const head = await client.head('/eleve/notes')
    head.assertStatus(200)
    head.assertHeader('cache-control', 'no-cache')
  })

  test('sends the whole file when a part is requested', async ({ client }) => {
    const response = await client.get('/main-ABCD1234.js').header('Range', 'bytes=9999-')
    response.assertStatus(200)
  })

  test('shows the application on an address named like a folder', async ({ client, assert }) => {
    const response = await client.get('/i18n').redirects(0)
    response.assertStatus(200)
    assert.include(response.text(), '<gadia-root>')
  })

  test('answers 404 on {$self}')
    .with(['/absent.js', '/.hidden', '/%2e%2e/package.json', '/api/inconnu', '/api/a/b.js'])
    .run(async ({ client, assert }, url) => {
      const response = await client.get(url)
      response.assertStatus(404)
      assert.notInclude(response.text(), '<gadia-root>')
    })

  test('keeps the application for reading only', async ({ client }) => {
    const response = await client.post('/eleve/notes')
    response.assertStatus(404)
  })

  test('is not limited', async ({ client, assert }) => {
    const statuses = new Set<number>()
    for (let i = 0; i < 10; i++) {
      for (const url of ['/', '/eleve/notes', '/main-ABCD1234.js']) {
        const response = await client.get(url)
        statuses.add(response.status())
      }
    }
    assert.deepEqual([...statuses], [200])
  })

  test('protects {$self} with security headers')
    .with(['/', '/main-ABCD1234.js', '/api', '/api/inconnu'])
    .run(async ({ client, assert }, url) => {
      const response = await client.get(url)
      assert.include(response.header('content-security-policy')!, "default-src 'self'")
      assert.include(response.header('content-security-policy')!, "frame-ancestors 'none'")
      response.assertHeader('x-content-type-options', 'nosniff')
      response.assertHeader('referrer-policy', 'same-origin')
    })

  test('forbids storing API answers', async ({ client }) => {
    const response = await client.get('/api')
    response.assertHeader('cache-control', 'no-store')
  })
})
