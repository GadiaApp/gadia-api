import { DateTime } from 'luxon'
import Account from '#models/account'
import MfaService from '#services/mfa_service'
import { codeAt } from '#services/totp'

const STEP_SECONDS = 30

export const currentStep = () => Math.floor(DateTime.now().toSeconds() / STEP_SECONDS)

/**
 * Gives a second step to an account. The code of the current step stays unused.
 */
export async function protect(account: Account) {
  const service = new MfaService()
  const { secret } = await service.start(account)
  const backupCodes = await service.finish(account.id, codeAt(secret, currentStep() - 1))
  return { secret, backupCodes, code: (gap = 0) => codeAt(secret, currentStep() + gap) }
}

export async function protectPerson(personId: string) {
  return protect(await Account.findByOrFail('personId', personId))
}
