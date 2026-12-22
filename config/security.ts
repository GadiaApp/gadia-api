import env from '#start/env'

const decodeBase64 = (value: string) => Buffer.from(value, 'base64')

export default {
  /**
   * No domain: cookies stay on the exact host, so that one school
   * never receives the cookies of another one.
   */
  cookies: {
    secure: env.get('APP_URL').startsWith('https://'),
    sameSite: 'lax' as const,
  },
  jwt: {
    publicKey: decodeBase64(env.get('JWT_PUBLIC_KEY_BASE64')).toString('utf8'),
    privateKey: decodeBase64(env.get('JWT_PRIVATE_KEY_BASE64')).toString('utf8'),
    issuer: env.get('APP_URL'),
    audience: 'gadia-api',
    accessTokenExpiration: env.get('JWT_ACCESS_TTL_SECONDS', 900),
  },
  refreshToken: {
    expiration: env.get('REFRESH_TTL_SECONDS', 2592000),
  },
  mfa: {
    issuer: 'GADIA',
    keyId: 'gad_mfa_key',
    key: decodeBase64(env.get('MFA_KEY_BASE64')),
  },
}
