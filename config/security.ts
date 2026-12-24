import env from '#start/env'

export default {
  cookies: {
    secure: env.get('APP_URL').startsWith('https://'),
  },
  mfa: {
    issuer: 'Gadia',
    host: new URL(env.get('APP_URL')).host,
    key: Buffer.from(env.get('MFA_KEY_BASE64'), 'base64'),
  },
}
