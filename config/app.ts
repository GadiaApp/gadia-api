import { defineConfig } from '@adonisjs/core/http'
import { cleanAddress, trustProxies } from '#services/client_address'
import env from '#start/env'
import security from '#config/security'

/**
 * Settings of the HTTP server.
 *
 * Only the trusted proxies may announce the address of a client, used by the
 * rate limit and the audit log. Cookies have no domain: they stay on the exact
 * host, so that one school never receives the cookies of another one.
 */
export const http = defineConfig({
  generateRequestId: true,
  allowMethodSpoofing: false,

  trustProxy: trustProxies(env.get('TRUSTED_PROXIES')),
  getIp: (request, ip) => cleanAddress(ip(), request.request.socket.remoteAddress),

  useAsyncLocalStorage: false,

  cookie: {
    domain: '',
    path: '/',
    maxAge: '2h',
    httpOnly: true,
    secure: security.cookies.secure,
    sameSite: 'lax',
  },
})
