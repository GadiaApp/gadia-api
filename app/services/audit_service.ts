import audit from '#config/audit'
import * as crypto from 'node:crypto'
import AuditLog from '#models/audit_log'
import { anonymizeAddress } from '#services/client_address'

export default class AuditService {
  public static async record({
    userId = null,
    action,
    ressourceType = null,
    ressourceId = null,
    meta = {},
    sensitive = false,
  }: {
    userId?: number | null
    action: string
    ressourceType?: string | null
    ressourceId?: number | null
    meta?: any
    sensitive?: boolean
  }) {
    let safeMeta = AuditService._sanitizeMeta(meta)

    if (sensitive && audit.storePii) {
      const key = audit.piiEncryptionKey

      if (key && safeMeta && typeof safeMeta === 'object') {
        const iv = crypto.randomBytes(16)
        const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
        cipher.setAAD(Buffer.from(JSON.stringify(safeMeta), 'utf8'))
        cipher.setAutoPadding(true)
        let encrypted = cipher.update(JSON.stringify(safeMeta))
        encrypted = Buffer.concat([encrypted, cipher.final()])
        const tag = cipher.getAuthTag()
        safeMeta = {
          __encrypted: true,
          iv,
          tag: tag.toString('hex'),
          data: encrypted.toString('hex'),
        }
      }
    }

    return AuditLog.create({
      userId,
      action,
      ressourceType,
      ressourceId,
      meta: safeMeta,
      sensitive,
    })
  }

  private static _sanitizeMeta(meta: any) {
    if (!meta) return null

    const copy = { ...meta }
    if (copy?.body) delete copy.body
    if (copy?.password) delete copy.password
    if (copy?.ssn) delete copy.ssn
    if (copy.ip) copy.ip = anonymizeAddress(copy.ip)
    return copy
  }
}
