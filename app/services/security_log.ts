import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author, SecurityEventKind } from '#contracts/logs'
import SecurityEvent from '#models/security_event'
import { anonymizeAddress } from '#services/client_address'

interface Entry extends Author {
  kind: SecurityEventKind
  personId: string | null
  detail?: string
}

/**
 * Log of the sign-ins and of the changes to accounts and rights. It never
 * contains a password, a code or a login that was typed.
 */
export default class SecurityLog {
  /**
   * A change gives its transaction: both are written, or none.
   */
  async record(entry: Entry, trx?: TransactionClientContract) {
    const { kind, personId, actorId, source, detail = null } = entry
    await SecurityEvent.create(
      {
        kind,
        personId,
        actorId,
        detail,
        address: anonymizeAddress(source?.address ?? '') || null,
        userAgent: source?.userAgent?.slice(0, 255) ?? null,
      },
      { client: trx }
    )
  }
}
