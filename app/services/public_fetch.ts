import dns from 'node:dns'
import { createWriteStream } from 'node:fs'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, isIPv6, type LookupFunction } from 'node:net'
import { pipeline } from 'node:stream/promises'
import config from '@adonisjs/core/services/config'

export interface Limits {
  timeoutMs: number
  mostBytes: number
}

const SHORT: Limits = { timeoutMs: 5000, mostBytes: 1024 * 1024 }
const MOST_REDIRECTIONS = 3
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

/**
 * Counts what really comes: the length that a server announces can lie
 */
async function* limited(answer: IncomingMessage, mostBytes: number) {
  let size = 0
  for await (const part of answer) {
    size += part.length
    if (size > mostBytes) throw new Error('The answer is too long')
    yield part as Buffer
  }
}

const WITHOUT_BODY = new Set([204, 205, 304])

async function open(target: string | URL, init: RequestInit, timeoutMs: number) {
  const url = new URL(target)
  const isLocal = allowsLocal() && url.protocol === 'http:' && url.hostname === LOCAL
  refuseUnsafe(url, isLocal)

  const { method = 'GET', body } = init
  const headers = {
    ...Object.fromEntries(new Headers(init.headers)),
    'accept-encoding': 'identity',
  }
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const send = isLocal ? httpRequest : httpsRequest
  const lookup = isLocal ? undefined : lookupPublic

  return new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = send(url, { method, headers, signal, lookup, agent: false }, resolve)
    outgoing.on('error', reject)
    outgoing.on('upgrade', (_answer, socket) => {
      socket.destroy()
      reject(new Error('The server answered with another protocol'))
    })
    outgoing.on('close', () => reject(new Error('The server closed the connection')))
    outgoing.end(body ? String(body) : undefined)
  })
}

/**
 * Same as "fetch", towards the servers of the internet only. An administrator types
 * the address: without these limits, a stolen account could read the network of the
 * server. A redirection is given back as it is, and the whole answer has to come
 * within a few seconds.
 */
export async function publicFetch(
  target: string | URL,
  init: RequestInit = {},
  { timeoutMs, mostBytes }: Limits = SHORT
): Promise<Response> {
  const answer = await open(target, init, timeoutMs)
  const content = Buffer.concat(await Array.fromAsync(limited(answer, mostBytes)))
  const status = answer.statusCode ?? 500
  return new Response(WITHOUT_BODY.has(status) ? null : content, {
    status,
    headers: Object.entries(answer.headersDistinct).flatMap(([name, values]) =>
      (values ?? []).map((value): [string, string] => [name, value])
    ),
  })
}

/**
 * Follows the redirections of open data, which often lives elsewhere than in its catalogue. Each
 * address is checked as the first one.
 */
async function follow(target: string, timeoutMs: number): Promise<IncomingMessage> {
  const deadline = Date.now() + timeoutMs
  let url = new URL(target)
  for (let count = 0; count <= MOST_REDIRECTIONS; count++) {
    const answer = await open(url, {}, Math.max(1, deadline - Date.now()))
    const { statusCode = 500, headers } = answer
    if (statusCode === 200) return answer
    answer.destroy()
    if (statusCode < 300 || statusCode >= 400 || !headers.location) {
      throw new Error(`The server answered ${statusCode}`)
    }
    url = new URL(headers.location, url)
  }
  throw new Error('Too many redirections')
}

export async function readPublicFile(target: string, limits: Limits): Promise<Buffer> {
  const answer = await follow(target, limits.timeoutMs)
  return Buffer.concat(await Array.fromAsync(limited(answer, limits.mostBytes)))
}

/**
 * Writes the answer as it comes: a large file never stands in the memory
 */
export async function savePublicFile(target: string, path: string, limits: Limits): Promise<void> {
  const answer = await follow(target, limits.timeoutMs)
  await pipeline(limited(answer, limits.mostBytes), createWriteStream(path))
}
