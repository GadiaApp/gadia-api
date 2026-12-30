import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import ProviderClient, { checkAccess } from '#services/sign_in_methods/provider_client'
import { newToken } from '#services/secret'
import { outcome } from '#tests/helpers/accounts'
import { type Spoiled, startFakeProvider } from '#tests/helpers/fake_provider'

const BACK = 'http://localhost:3333/api/auth/providers/one/return'
const past = () => Math.floor(Date.now() / 1000) - 600

async function start(cleanup: TestContext['cleanup']) {
  const provider = await startFakeProvider()
  cleanup(() => provider.stop())
  const access = { ...provider.keys, id: randomUUID(), name: 'Mon ENT', updatedAt: DateTime.now() }
  const client = new ProviderClient(access)
  const signIn = async (subject = 'sub-1') => {
    const state = newToken()
    const url = new URL(provider.signIn(await client.startUrl(state, BACK), subject))
    return { state, url, finish: () => client.finish(url, state) }
  }
  return { provider, client, signIn }
}

test.group('Identity provider', () => {
  test('tells who signed in', async ({ assert, cleanup }) => {
    const { signIn } = await start(cleanup)
    const { finish } = await signIn()
    assert.deepEqual(await finish(), {
      ...{ subject: 'sub-1', sessionId: 'sid-sub-1', shownName: 'Émile Colin' },
    })
  })

  test('works without a session of the provider, nor a name', async ({ assert, cleanup }) => {
    const { provider, signIn } = await start(cleanup)
    provider.spoil({ claims: { sid: undefined, name: 42 } })
    const { finish } = await signIn()
    assert.deepEqual(await finish(), {
      ...{ subject: 'sub-1', sessionId: null, shownName: null },
    })
  })

  test('is refused with {what}')
    .with([
      { what: 'no signature', spoiled: { algorithm: 'none' } },
      { what: 'a signature made with the secret', spoiled: { algorithm: 'HS256' } },
      { what: 'an unknown key', spoiled: { key: 'unknown' } },
      { what: 'another audience', spoiled: { claims: { aud: 'other' } } },
      { what: 'another issuer', spoiled: { claims: { iss: 'https://other.example.org' } } },
      { what: 'an identity that is over', spoiled: { claims: { iat: past(), exp: past() + 60 } } },
      { what: 'the nonce of another request', spoiled: { claims: { nonce: 'other' } } },
      { what: 'no nonce', spoiled: { claims: { nonce: undefined } } },
      { what: 'nobody', spoiled: { claims: { sub: undefined } } },
      {
        what: 'a notice of the end of a session',
        spoiled: {
          claims: {
            nonce: undefined,
            events: { 'http://schemas.openid.net/event/backchannel-logout': {} },
          },
        },
      },
      { what: 'a wrong secret', spoiled: { answer: 'refused' } },
    ] satisfies { what: string; spoiled: Partial<Spoiled> }[])
    .run(async ({ assert, cleanup }, { spoiled }) => {
      const { provider, signIn } = await start(cleanup)
      const { finish } = await signIn()
      provider.spoil(spoiled)
      assert.equal(await outcome(finish()), 'E_PROVIDER_REFUSED')
    })

  test('is refused with a code that was already used', async ({ assert, cleanup }) => {
    const { signIn } = await start(cleanup)
    const { finish } = await signIn()
    assert.equal(await outcome(finish()), 'done')
    assert.equal(await outcome(finish()), 'E_PROVIDER_REFUSED')
  })

  test('fails when its answer is {$self}')
    .with(['slow', 'huge', 'empty'] as const)
    .run(async ({ assert, cleanup }, answer) => {
      const { provider, signIn } = await start(cleanup)
      const { finish } = await signIn()
      provider.spoil({ answer })
      const begun = performance.now()
      assert.equal(await outcome(finish()), 'E_PROVIDER_UNREACHABLE')
      assert.isBelow(performance.now() - begun, 6000)
    })
    .timeout(8000)

  test('can change its key', async ({ assert, cleanup }) => {
    const { provider, signIn } = await start(cleanup)
    const first = await signIn()
    assert.equal(await outcome(first.finish()), 'done')
    await provider.renewKey()
    const realNow = Date.now
    Date.now = () => realNow() + 61_000
    cleanup(() => {
      Date.now = realNow
    })
    const second = await signIn()
    assert.equal(await outcome(second.finish()), 'done')
  })

  test('receives a proof of the browser only in the safe way', async ({ assert, cleanup }) => {
    const plain = await start(cleanup)
    const without = await plain.signIn()
    await without.finish()
    assert.isFalse(plain.provider.requests.some(({ text }) => text.includes('code_verifier')))

    const safe = await start(cleanup)
    safe.provider.spoil({ methods: ['plain', 'S256'] })
    const url = new URL(await safe.client.startUrl(newToken(), BACK))
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    const { finish } = await safe.signIn()
    await finish()
    assert.isTrue(safe.provider.requests.some(({ text }) => /code_verifier=\w{64}/.test(text)))
  })

  test('receives the secret where it reads it', async ({ assert, cleanup }) => {
    const { provider, signIn } = await start(cleanup)
    provider.spoil({ auth: ['client_secret_post'] })
    const { finish } = await signIn()
    assert.equal(await outcome(finish()), 'done')
    const token = provider.requests.find(({ path }) => path === '/oauth2/token')!
    assert.isUndefined(token.headers.authorization)
  })

  test('leaves no secret in an error', async ({ assert, cleanup }) => {
    const { provider, signIn } = await start(cleanup)
    const { finish } = await signIn()
    provider.spoil({ key: 'unknown' })
    const error = await finish().catch((failure) => failure)
    const text = inspect(error, { depth: 10, showHidden: true })
    assert.notMatch(text, /code-[0-9a-f]{8}|eyJ|fake-secret/)
  })

  test('says whether the settings are right', async ({ assert, cleanup }) => {
    const { provider } = await start(cleanup)
    const { keys } = provider
    assert.equal(await checkAccess(keys), 'found')
    assert.equal(await checkAccess({ ...keys, clientSecret: 'wrong' }), 'wrong_answer')
    assert.equal(await checkAccess({ ...keys, issuer: `${keys.issuer}/no` }), 'wrong_answer')
    assert.equal(await checkAccess({ ...keys, issuer: 'http://127.0.0.1:1' }), 'unreachable')
    assert.equal(await checkAccess({ ...keys, issuer: 'https://10.0.0.1' }), 'unreachable')
  })
})
