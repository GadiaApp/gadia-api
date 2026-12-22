import { test } from '@japa/runner'
import { decodeJwt } from 'jose'
import JwtService from '#services/jwt_service'

test.group('JwtService', () => {
  test('issues a token that expires after the requested duration', async ({ assert }) => {
    const token = await JwtService.signAccessToken({ sub: '1' }, 900)
    const { iat, exp } = decodeJwt(token)

    const payload = await JwtService.verifyAccessToken(token)

    assert.equal(exp! - iat!, 900)
    assert.equal(payload?.sub, '1')
  })

  test('rejects an altered token', async ({ assert }) => {
    const token = await JwtService.signAccessToken({ sub: '1' })
    const [header, , signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ sub: '2' })).toString('base64url')

    assert.isNull(await JwtService.verifyAccessToken([header, forged, signature].join('.')))
  })
})
