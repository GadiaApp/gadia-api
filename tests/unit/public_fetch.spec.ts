import dns from 'node:dns'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { type AddressInfo, createServer as createPlain } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import config from '@adonisjs/core/services/config'
import {
  AddressRefused,
  isPublicAddress,
  publicFetch,
  readPublicFile,
  savePublicFile,
} from '#services/public_fetch'

type Cleanup = TestContext['cleanup']

async function listen(cleanup: Cleanup, answer: RequestListener) {
  config.set('identity.allowsLocalProvider', true)
  const server = createServer(answer)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanup(() => {
    config.set('identity.allowsLocalProvider', false)
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/**
 * Makes every name lead to these addresses
 */
function resolveTo(cleanup: Cleanup, ...addresses: string[]) {
  const original = dns.lookup
  const names: string[] = []
  dns.lookup = ((name: string, _: unknown, callback: (...values: unknown[]) => void) => {
    names.push(name)
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    )
  }) as unknown as typeof dns.lookup
  cleanup(() => {
    dns.lookup = original
  })
  return names
}

test.group('Public addresses', () => {
  test('leave out {$self}')
    .with([
      '127.0.0.1',
      '10.1.2.3',
      '100.64.0.1',
      '169.254.169.254',
      '172.31.0.1',
      '192.168.1.1',
      '0.0.0.0',
      '255.255.255.255',
      '::',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:10.0.0.1',
      '::ffff:8.8.8.8',
      '64:ff9b::a00:1',
      '2002:7f00:1::',
      '2001:db8::1',
      'localhost',
    ])
    .run(({ assert }, address) => assert.isFalse(isPublicAddress(address)))

  test('keep {$self}')
    .with(['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4007::1'])
    .run(({ assert }, address) => assert.isTrue(isPublicAddress(address)))
})

test.group('Public fetch', () => {
  test('refuses {$self}')
    .with([
      'http://example.org',
      'http://127.0.0.1',
      'https://127.0.0.1',
      'https://[::1]',
      'https://2130706433',
      'https://0x7f.1',
      'https://user:secret@example.org',
      'file:///etc/hosts',
    ])
    .run(async ({ assert, cleanup }, url) => {
      const names = resolveTo(cleanup, '8.8.8.8')
      const error = await publicFetch(url).catch((failure) => failure)
      assert.instanceOf(error, AddressRefused)
      assert.isEmpty(names)
    })

  test('refuses a name when one of its addresses is private', async ({ assert, cleanup }) => {
    const names = resolveTo(cleanup, '8.8.8.8', '10.0.0.1')
    const error = await publicFetch('https://ent.example.org').catch((failure) => failure)
    assert.instanceOf(error, AddressRefused)
    assert.deepEqual(names, ['ent.example.org'])
  })

  test('sends what it was given, and reads the answer', async ({ assert, cleanup }) => {
    const seen: string[] = []
    const url = await listen(cleanup, async (request, response) => {
      const parts: Buffer[] = []
      for await (const part of request) parts.push(part)
      seen.push(`${request.method} ${request.url} ${request.headers['x-test']} ${parts.join('')}`)
      response.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"no"}')
    })
    const answer = await publicFetch(`${url}/token?a=1`, {
      method: 'POST',
      headers: { 'x-test': 'yes' },
      body: new URLSearchParams({ code: 'a b' }),
    })
    assert.deepEqual(seen, ['POST /token?a=1 yes code=a+b'])
    assert.equal(answer.status, 400)
    assert.equal(answer.headers.get('content-type'), 'application/json')
    assert.deepEqual(await answer.json(), { error: 'no' })
  })

  test('gives up on an answer that is too long', async ({ assert, cleanup }) => {
    const url = await listen(cleanup, (_, response) => response.end('x'.repeat(2 * 1024 * 1024)))
    await assert.rejects(() => publicFetch(url), 'The answer is too long')
  })

  test('gives up on an answer that never ends', async ({ assert, cleanup }) => {
    let timer: NodeJS.Timeout | undefined
    const url = await listen(cleanup, (_, response) => {
      timer = setInterval(() => response.write('x'), 200)
    })
    cleanup(() => clearInterval(timer))
    const start = performance.now()
    await assert.rejects(() => publicFetch(url))
    assert.isBelow(performance.now() - start, 6000)
  }).timeout(8000)

  test('does not follow a redirection', async ({ assert, cleanup }) => {
    let count = 0
    const url = await listen(cleanup, (_, response) => {
      count++
      response.writeHead(302, { location: '/elsewhere' }).end()
    })
    const { status } = await publicFetch(url)
    assert.deepEqual([status, count], [302, 1])
  })
})

const LIMITS = { timeoutMs: 2000, mostBytes: 1000 }

test.group('Public files', () => {
  test('are found behind a redirection', async ({ assert, cleanup }) => {
    const folder = await mkdtemp(join(tmpdir(), 'gadia-'))
    cleanup(() => rm(folder, { recursive: true }))
    const url = await listen(cleanup, ({ url: path }, response) => {
      if (path === '/file') response.end('timetable')
      else response.writeHead(302, { location: '/file' }).end()
    })
    assert.equal(String(await readPublicFile(`${url}/catalogue`, LIMITS)), 'timetable')
    await savePublicFile(`${url}/catalogue`, join(folder, 'file'), LIMITS)
    assert.equal(await readFile(join(folder, 'file'), 'utf8'), 'timetable')
  })

  test('are refused when a redirection leads to {$self}')
    .with(['http://10.0.0.1/', 'https://169.254.169.254/latest', 'file:///etc/hosts'])
    .run(async ({ assert, cleanup }, location) => {
      const url = await listen(cleanup, (_, response) =>
        response.writeHead(302, { location }).end()
      )
      const error = await readPublicFile(url, LIMITS).catch((failure) => failure)
      assert.instanceOf(error, AddressRefused)
    })

  test('are refused when they turn in circles', async ({ assert, cleanup }) => {
    const url = await listen(cleanup, (_, response) =>
      response.writeHead(302, { location: '/again' }).end()
    )
    await assert.rejects(() => readPublicFile(url, LIMITS), 'Too many redirections')
  })

  test('are refused when they are missing, or too long', async ({ assert, cleanup }) => {
    const url = await listen(cleanup, ({ url: path }, response) =>
      response.writeHead(path === '/long' ? 200 : 404).end('x'.repeat(2000))
    )
    await assert.rejects(() => readPublicFile(url, LIMITS), 'The server answered 404')
    await assert.rejects(() => readPublicFile(`${url}/long`, LIMITS), 'The answer is too long')
  })
})

test.group('Another protocol', () => {
  test('is refused at once', async ({ assert, cleanup }) => {
    config.set('identity.allowsLocalProvider', true)
    const server = createPlain((socket) => {
      socket.on('error', () => {})
      socket.once('data', () =>
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\n'
        )
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    cleanup(() => {
      config.set('identity.allowsLocalProvider', false)
      server.close()
    })
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    await assert.rejects(() => readPublicFile(url, LIMITS), /another protocol/)
  })
})
