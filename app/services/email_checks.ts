import { randomInt } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { emailCheckText } from '#services/mail_texts'
import Mailer from '#services/mailer'
import { keyedHash } from '#services/secret'

export const hashEmailCode = (checkId: string, typed: string) =>
  keyedHash('email-code', `${checkId}\0${typed.replace(/\D/g, '')}`)

/**
 * Sends the code of a request, unless another one took its place. A code that
 * could not be sent is replaced at the next try.
 */
export async function sendCheck(id: string) {
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  const [check] = await db
    .from('email_checks')
    .where({ id })
    .where('expires_at', '>', DateTime.now().toJSDate())
    .update({ code_hash: hashEmailCode(id, code) }, ['address'])
  if (!check) return

  const shown = `${code.slice(0, 3)} ${code.slice(3)}`
  await new Mailer().send({ to: check.address, ...emailCheckText(shown) })
}
