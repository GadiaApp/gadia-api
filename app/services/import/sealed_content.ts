import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import env from '#start/env'

const IV = 12
const TAG = 16
const key = Buffer.from(hkdfSync('sha256', env.get('APP_KEY'), '', 'import-files', 32))

/**
 * Encrypts what an import keeps of a file: a backup made before the end of the
 * import would hold it.
 */
export function sealContent(content: Uint8Array): Buffer {
  const iv = randomBytes(IV)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const sealed = [cipher.update(content), cipher.final()]
  return Buffer.concat([iv, cipher.getAuthTag(), ...sealed])
}

export function openContent(sealed: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV), {
    authTagLength: TAG,
  })
  decipher.setAuthTag(sealed.subarray(IV, IV + TAG))
  return Buffer.concat([decipher.update(sealed.subarray(IV + TAG)), decipher.final()])
}
