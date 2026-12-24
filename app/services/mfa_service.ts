import { authenticator } from 'otplib'
import security from '#config/security'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export default class MfaService {
  static generateSecret() {
    return authenticator.generateSecret()
  }

  static otpAuthUri(accountName: string, secret: string) {
    return authenticator.keyuri(accountName, security.mfa.issuer, secret)
  }

  static verify(code: string, secret: string) {
    return authenticator.check(code, secret)
  }

  /**
   * Returns "iv.tag.ciphertext" (base64url). The account id is authenticated,
   * so a secret copied to another account cannot be decrypted.
   */
  static encryptSecret(accountId: string, secret: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', security.mfa.key, iv)
    cipher.setAAD(Buffer.from(`totp:${accountId}`))
    const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), enc].map((part) => part.toString('base64url')).join('.')
  }

  static decryptSecret(accountId: string, stored: string) {
    const [iv, tag, enc] = stored.split('.').map((part) => Buffer.from(part, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', security.mfa.key, iv, { authTagLength: 16 })
    decipher.setAAD(Buffer.from(`totp:${accountId}`))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
  }
}
