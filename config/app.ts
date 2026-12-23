import { defineConfig } from '@adonisjs/core/http'
import { cleanAddress, trustProxies } from '#services/client_address'
import env from '#start/env'
import security from '#config/security'

/**
 * The configuration settings used by the HTTP server
 */
export const http = defineConfig({
  generateRequestId: true,
  allowMethodSpoofing: false,

  /**
   * Only these proxies may announce the address of a client, used by the
   * rate limit and the audit log
   */
  trustProxy: trustProxies(env.get('TRUSTED_PROXIES')),
  getIp: (request, ip) => cleanAddress(ip(), request.request.socket.remoteAddress),

  /**
   * Enabling async local storage will let you access HTTP context
   * from anywhere inside your application.
   */
  useAsyncLocalStorage: false,

  /**
   * No domain: cookies stay on the exact host, so that one school never
   * receives the cookies of another one
   */
  cookie: {
    domain: '',
    path: '/',
    maxAge: '2h',
    httpOnly: true,
    secure: security.cookies.secure,
    sameSite: 'lax',
  },
})
