import { isIP, isIPv4, isIPv6 } from 'node:net'
import proxyAddr from 'proxy-addr'

/**
 * Ranges known by name. They contain proxies, but also the devices of the
 * school.
 */
export const LOCAL_RANGES = ['loopback', 'linklocal', 'uniquelocal']

/**
 * Tells which machines may announce the address of a client. A local range
 * is only believed for the machine directly connected to the server:
 * beyond it, a pupil could make up an address. Another proxy further away
 * must be listed by its address.
 */
export function trustProxies(proxies: string[]) {
  const nearest = proxyAddr.compile(proxies)
  const further = proxyAddr.compile(proxies.filter((proxy) => !LOCAL_RANGES.includes(proxy)))
  return (address: string, hop: number) => (hop === 0 ? nearest : further)(address, hop)
}

/**
 * Removes the port and the prefix of an IPv4 address written in IPv6. A
 * value that is not an address is replaced by the one of the connection.
 */
export function cleanAddress(value: string, connection = ''): string {
  for (const candidate of [value, connection]) {
    const address = candidate
      .replace(/^\[(.*)\](:\d+)?$/, '$1')
      .replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1')
      .replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1')
    if (isIP(address)) return address
  }
  return ''
}

/**
 * First groups of an IPv6 address, without leading zeros
 */
function ipv6Network(address: string, groups: number) {
  const [head, tail = ''] = address.split('%')[0].split('::')
  const split = (part: string) => part.split(':').filter(Boolean)
  const start = split(head)
  const end = split(tail)
  const zeros = Array.from({ length: Math.max(0, 8 - start.length - end.length) }, () => '0')
  const network = [...start, ...zeros, ...end].slice(0, groups)
  return `${network.map((group) => Number.parseInt(group, 16).toString(16)).join(':')}::`
}

/**
 * Keeps the network only, for the audit log
 */
export function anonymizeAddress(address: string): string {
  if (isIPv4(address)) return address.replace(/\d+$/, '0')
  return isIPv6(address) ? ipv6Network(address, 3) : ''
}

/**
 * A single device often owns a whole IPv6 network (/64)
 */
export function rateLimitKey(address: string): string {
  return isIPv6(address) ? ipv6Network(address, 4) : address
}
