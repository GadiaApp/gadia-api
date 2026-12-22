import env from '#start/env'

const decodeBase64 = (value: string) => Buffer.from(value, 'base64')

export default {
  cookies: {
    domain: env.get('COOKIE_DOMAIN'),
    secure: env.get('COOKIE_SECURE') === 'true',
    sameSite: 'lax' as const,
  },
  tls: { forceHttps: true },
  jwt: {
    publicKey: decodeBase64(env.get('JWT_PUBLIC_KEY_BASE64', '')).toString('utf8'),
    privateKey: decodeBase64(env.get('JWT_PRIVATE_KEY_BASE64', '')).toString('utf8'),
    issuer: env.get('JWT_ISSUER', 'http://localhost'),
    audience: env.get('JWT_AUDIENCE'),
    accessTokenExpiration: env.get('JWT_ACCESS_TTL_SECONDS', '900'),
  },
  refreshToken: {
    expiration: env.get('REFRESH_TTL_SECONDS'),
    defaultDays: env.get('REFRESH_REMEMBER_DEFAULT_DAYS'),
  },
  mfa: {
    issuer: env.get('MFA_ISSUER', 'GADIA'),
    keyId: env.get('MFA_KEY_ID', 'gad_mfa_key'),
    key: decodeBase64(env.get('MFA_KEY_BASE64', '')),
  },
}
