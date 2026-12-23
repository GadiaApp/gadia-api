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
    return AuditLog.create({
      userId,
      action,
      ressourceType,
      ressourceId,
      meta: AuditService._sanitizeMeta(meta),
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
