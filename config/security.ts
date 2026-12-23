import env from '#start/env'

export default {
  cookies: {
    secure: env.get('APP_URL').startsWith('https://'),
  },
  mfa: {
    issuer: 'GADIA',
    key: Buffer.from(env.get('MFA_KEY_BASE64'), 'base64'),
  },
}
