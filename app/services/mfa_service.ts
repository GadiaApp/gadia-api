import { authenticator } from 'otplib'
import type User from '#models/user'
import security from '#config/security'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export default class MfaService {
  static async generateSecret(user: User) {
    const secret = authenticator.generateSecret()

    user.mfaSecret = this.encryptForUser(user.id, secret)
    user.mfaKeyId = security.mfa.keyId
    await user.save()
    return secret
  }

  static otpAuthUri(userEmail: string, secret: string) {
    const issuer = security.mfa.issuer
    return authenticator.keyuri(userEmail, issuer, secret)
  }

  static verify(code: string, secret: string) {
    return authenticator.check(code, secret)
  }

  static verifyForUser(user: User, code: string) {
    if (!user.mfaSecret) return false
    return this.verify(code, this.decryptForUser(user.id, user.mfaSecret))
  }

  /**
   * Stored as "iv.tag.ciphertext" (base64url). The user id is authenticated,
   * so a secret copied to another account cannot be decrypted.
   */
  private static encryptForUser(userId: number, plaintext: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', security.mfa.key, iv)
    cipher.setAAD(Buffer.from(`totp:${userId}`))
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), enc].map((part) => part.toString('base64url')).join('.')
  }

  private static decryptForUser(userId: number, stored: string) {
    const [iv, tag, enc] = stored.split('.').map((part) => Buffer.from(part, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', security.mfa.key, iv, { authTagLength: 16 })
    decipher.setAAD(Buffer.from(`totp:${userId}`))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
  }
}
