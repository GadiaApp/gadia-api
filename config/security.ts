import env from '#start/env'

export default {
  /**
   * No domain: cookies stay on the exact host, so that one school
   * never receives the cookies of another one.
   */
  cookies: {
    secure: env.get('APP_URL').startsWith('https://'),
    sameSite: 'lax' as const,
  },
  mfa: {
    issuer: 'GADIA',
    key: Buffer.from(env.get('MFA_KEY_BASE64'), 'base64'),
  },
}
