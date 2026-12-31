import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import SubstitutionOffer from '#models/substitution_offer'
import { lockSchoolSettings } from '#services/school_identity'
import SecurityLog from '#services/security_log'

/**
 * Turned off, what nobody has taken yet is withdrawn: it would otherwise come back later.
 */
export async function switchOffers(isOn: boolean, author: Author, trx: TransactionClientContract) {
  const settings = await lockSchoolSettings(trx)
  if (settings.offersSubstitutions === isOn) return
  await settings.merge({ offersSubstitutions: isOn }).save()
  if (!isOn) await SubstitutionOffer.query({ client: trx }).whereNull('takenAt').delete()
  const detail = `substitution.offers ${isOn ? 'on' : 'off'}`
  await new SecurityLog().record(
    { kind: 'setting_changed', personId: null, detail, ...author },
    trx
  )
}
