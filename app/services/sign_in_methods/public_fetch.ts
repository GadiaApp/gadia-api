import dns from 'node:dns'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, isIPv6, type LookupFunction } from 'node:net'
import config from '@adonisjs/core/services/config'

const TIMEOUT_MS = 5000
const MOST_BYTES = 1024 * 1024
const LOCAL = '127.0.0.1'

const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]

/**
 * Parts of the public range that lead to another address, or to nobody
 */
const SPECIAL_V6: [string, number][] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
]

const refusedV4 = new BlockList()
for (const [network, prefix] of PRIVATE_V4) refusedV4.addSubnet(network, prefix)
const refusedV6 = new BlockList()
for (const [network, prefix] of SPECIAL_V6) refusedV6.addSubnet(network, prefix, 'ipv6')
const publicV6 = new BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')

export class AddressRefused extends Error {}

export function isPublicAddress(address: string): boolean {
  if (isIPv6(address)) return publicV6.check(address, 'ipv6') && !refusedV6.check(address, 'ipv6')
  return isIP(address) === 4 && !refusedV4.check(address)
}

const allowsLocal = () => config.get<boolean>('identity.allowsLocalProvider', false)

/**
 * Gives the connection only the addresses that were just checked: a name that is
 * looked up twice could lead somewhere else the second time.
 */
const lookupPublic: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, found) => {
    const addresses = found ?? []
    const isRefused =
      addresses.length === 0 || !addresses.every((one) => isPublicAddress(one.address))
    const failure = error ?? (isRefused ? new AddressRefused('This address is not public') : null)
    if (failure) return callback(failure, '', 0)
    if (options.all) return callback(null, addresses)
    const [{ address, family }] = addresses
    return callback(null, address, family)
  })
}

/**
 * An address made of numbers is never looked up, so it is checked here.
 */
function refuseUnsafe({ protocol, hostname, username, password }: URL, isLocal: boolean) {
  const address = hostname.replace(/^\[|\]$/g, '')
  const isPrivate = isIP(address) !== 0 && !isPublicAddress(address)
  if (isLocal) return
  if (protocol !== 'https:' || username || password || isPrivate) {
    throw new AddressRefused('This address is not public')
  }
}

async function readBody(answer: IncomingMessage): Promise<Buffer<ArrayBuffer>> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of answer) {
    size += part.length
    if (size > MOST_BYTES) throw new Error('The answer is too long')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

const WITHOUT_BODY = new Set([204, 205, 304])

/**
 * Same as "fetch", towards the servers of the internet only. An administrator types
 * the address: without these limits, a stolen account could read the network of the
 * server. A redirection is given back as it is, and the whole answer has to come
 * within a few seconds.
 */
export async function publicFetch(target: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(target)
  const isLocal = allowsLocal() && url.protocol === 'http:' && url.hostname === LOCAL
  refuseUnsafe(url, isLocal)

  const { method = 'GET', body } = init
  const headers = {
    ...Object.fromEntries(new Headers(init.headers)),
    'accept-encoding': 'identity',
  }
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const send = isLocal ? httpRequest : httpsRequest
  const lookup = isLocal ? undefined : lookupPublic

  const answer = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = send(url, { method, headers, signal, lookup, agent: false }, resolve)
    outgoing.on('error', reject)
    outgoing.end(body ? String(body) : undefined)
  })
  const content = await readBody(answer)
  const status = answer.statusCode ?? 500
  return new Response(WITHOUT_BODY.has(status) ? null : content, {
    status,
    headers: Object.entries(answer.headersDistinct).flatMap(([name, values]) =>
      (values ?? []).map((value): [string, string] => [name, value])
    ),
  })
}
