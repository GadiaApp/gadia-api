import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from 'jose'
import config from '@adonisjs/core/services/config'

const CLIENT = { clientId: 'gadia-yourcenar', clientSecret: 'fake-secret_for.tests' }

export interface Spoiled {
  algorithm: 'none' | 'HS256'

  /**
   * Signs with a key that it does not publish
   */
  key: 'unknown'

  /**
   * Replaces what the identity says. An undefined value removes it.
   */
  claims: Record<string, unknown>
  answer: 'slow' | 'huge' | 'empty' | 'refused'

  /**
   * How it accepts a proof of the browser
   */
  methods: string[]

  /**
   * How it reads the secret
   */
  auth: string[]
}

export interface ProviderRequest {
  path: string
  headers: IncomingHttpHeaders
  text: string
}

async function createKey() {
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  const kid = await calculateJwkThumbprint(jwk)
  return { privateKey, kid, jwk: { ...jwk, kid, use: 'sig', alg: 'RS256' } }
}

const reply = (response: ServerResponse, status: number, body: object) =>
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

/**
 * Stands for the portal of a school. It speaks as the real one does: its address has
 * a path, and it reads the secret without decoding it.
 */
export async function startFakeProvider() {
  let key = await createKey()
  const unknownKey = await createKey()
  let spoiled: Partial<Spoiled> = {}
  const codes = new Map<string, { subject: string; nonce: string | null }>()
  const requests: ProviderRequest[] = []
  const server = createServer(async (incoming, response) => {
    const parts: Buffer[] = []
    for await (const part of incoming) parts.push(part)
    const { url: path = '', headers } = incoming
    const text = Buffer.concat(parts).toString('utf8')
    requests.push({ path, headers, text })
    if (path === '/openid/.well-known/openid-configuration') return reply(response, 200, describe())
    if (path === '/openid/jwks') return reply(response, 200, { keys: [key.jwk] })
    if (path === '/oauth2/token') return exchange(response, headers, new URLSearchParams(text))
    return reply(response, 404, {})
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.set('identity.allowsLocalProvider', true)
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const issuer = `${origin}/openid`

  const describe = () => ({
    issuer,
    authorization_endpoint: `${origin}/oauth2/auth`,
    token_endpoint: `${origin}/oauth2/token`,
    end_session_endpoint: `${origin}/logout`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: spoiled.auth ?? ['client_secret_basic'],
    code_challenge_methods_supported: spoiled.methods ?? ['plain'],
  })

  async function signClaims(own: Record<string, unknown>) {
    const now = Math.floor(Date.now() / 1000)
    const base = { iss: issuer, aud: CLIENT.clientId, iat: now, exp: now + 300 }
    const claims = { ...base, ...own, ...spoiled.claims }
    if (spoiled.algorithm === 'none') return new UnsecuredJWT(claims).encode()
    if (spoiled.algorithm === 'HS256') {
      const secret = new TextEncoder().encode(CLIENT.clientSecret)
      return new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(secret)
    }
    const { privateKey } = spoiled.key ? unknownKey : key
    return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: key.kid }).sign(privateKey)
  }

  const sign = (subject: string, nonce: string | null) =>
    signClaims({
      ...{ sub: subject, nonce, sid: `sid-${subject}` },
      ...{ name: 'Émile Colin', email: 'emile@example.org' },
    })

  async function exchange(
    response: ServerResponse,
    { authorization = '' }: IncomingHttpHeaders,
    body: URLSearchParams
  ) {
    if (spoiled.answer === 'slow') return
    if (spoiled.answer === 'huge') return response.end('x'.repeat(2 * 1024 * 1024))
    if (spoiled.answer === 'empty') return response.end()
    const given = Buffer.from(authorization.replace('Basic ', ''), 'base64').toString('utf8')
    const pair = `${CLIENT.clientId}:${CLIENT.clientSecret}`
    const inBody = `${body.get('client_id')}:${body.get('client_secret')}`
    if (spoiled.answer === 'refused' || (given !== pair && inBody !== pair)) {
      return reply(response, 401, { error: 'invalid_client' })
    }
    const code = body.get('code') ?? ''
    const known = codes.get(code)
    codes.delete(code)
    if (!known) return reply(response, 400, { error: 'invalid_grant' })
    const token = await sign(known.subject, known.nonce)
    return reply(response, 200, { access_token: 'unused', token_type: 'Bearer', id_token: token })
  }

  return {
    keys: { issuer, ...CLIENT },
    requests,

    /**
     * Plays somebody who is signed in there: returns where they are sent back
     */
    signIn(startUrl: string, subject: string) {
      const asked = new URL(startUrl).searchParams
      const code = `code-${randomUUID()}`
      codes.set(code, { subject, nonce: asked.get('nonce') })
      const back = new URL(asked.get('redirect_uri')!)
      back.search = new URLSearchParams({ code, state: asked.get('state')! }).toString()
      return back.href
    },
    /**
     * Writes what it sends when somebody signs out there
     */
    writeNotice: (own: Record<string, unknown>) =>
      signClaims({
        jti: randomUUID(),
        events: { 'http://schemas.openid.net/event/backchannel-logout': {} },
        ...own,
      }),
    spoil(change: Partial<Spoiled>) {
      spoiled = change
    },
    async renewKey() {
      key = await createKey()
    },
    stop() {
      config.set('identity.allowsLocalProvider', false)
      server.closeAllConnections()
      server.close()
    },
  }
}

export type FakeProvider = Awaited<ReturnType<typeof startFakeProvider>>
