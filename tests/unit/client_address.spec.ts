import { test } from '@japa/runner'
import proxyAddr from 'proxy-addr'
import type { IncomingMessage } from 'node:http'
import {
  anonymizeAddress,
  cleanAddress,
  rateLimitKey,
  trustProxies,
} from '#services/client_address'

/**
 * Address found for a connection from "peer", with this X-Forwarded-For
 */
function clientOf(proxies: string[], peer: string, forwarded: string) {
  const request = {
    socket: { remoteAddress: peer },
    headers: { 'x-forwarded-for': forwarded },
  } as unknown as IncomingMessage
  return cleanAddress(proxyAddr(request, trustProxies(proxies)), peer)
}

test.group('Client address | proxies', () => {
  const local = ['loopback', 'uniquelocal']

  test('believes a proxy on a private network', ({ assert }) => {
    assert.equal(clientOf(local, '172.18.0.3', '203.0.113.9'), '203.0.113.9')
    assert.equal(clientOf(local, '::ffff:172.18.0.3', '203.0.113.9'), '203.0.113.9')
    assert.equal(clientOf(local, '172.18.0.3', '10.1.2.3'), '10.1.2.3')
  })

  test('ignores an address made up by a client of the private network', ({ assert }) => {
    assert.equal(clientOf(local, '172.18.0.1', '9.9.9.9, 192.168.1.10'), '192.168.1.10')
  })

  test('goes through a second proxy only when its address is listed', ({ assert }) => {
    const forwarded = '203.0.113.9, 192.168.1.10'
    assert.equal(clientOf([...local, '192.168.1.10'], '172.18.0.1', forwarded), '203.0.113.9')
  })

  test('ignores an unknown proxy', ({ assert }) => {
    assert.equal(clientOf(local, '198.51.100.1', '203.0.113.9'), '198.51.100.1')
  })

  test('replaces a value that is not an address: {$self}')
    .with(['unknown', 'x'.repeat(400), ''])
    .run(({ assert }, value) => {
      assert.equal(clientOf(local, '172.18.0.3', value), '172.18.0.3')
    })

  test('removes a port and the IPv4 prefix', ({ assert }) => {
    assert.equal(clientOf(local, '172.18.0.3', '203.0.113.9:5555'), '203.0.113.9')
    assert.equal(clientOf(local, '172.18.0.3', '[2001:db8::1]:5555'), '2001:db8::1')
    assert.equal(clientOf(local, '172.18.0.3', '::ffff:203.0.113.9'), '203.0.113.9')
  })
})

test.group('Client address | privacy and limits', () => {
  test('anonymizes addresses', ({ assert }) => {
    assert.equal(anonymizeAddress('203.0.113.77'), '203.0.113.0')
    assert.equal(anonymizeAddress('2001:db8:1234:5678::1'), '2001:db8:1234::')
    assert.equal(anonymizeAddress('::1'), '0:0:0::')
  })

  test('counts a whole IPv6 network as one client', ({ assert }) => {
    assert.equal(rateLimitKey('203.0.113.77'), '203.0.113.77')
    assert.equal(rateLimitKey('2001:db8:1:2::1'), rateLimitKey('2001:db8:1:2:ffff::9'))
    assert.notEqual(rateLimitKey('2001:db8:1:2::1'), rateLimitKey('2001:db8:1:3::1'))
  })
})
