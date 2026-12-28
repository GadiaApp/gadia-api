import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Letter from '#models/letter'
import { describeName } from '#services/names'

/**
 * Lists the letters made about a pupil since a day, the last first
 */
export async function listLetters(pupilId: string, from: string, client: QueryClientContract) {
  const rows = await Letter.query({ client })
    .where({ pupilId })
    .where('createdAt', '>=', from)
    .preload('author')
    .orderBy('createdAt', 'desc')
    .orderBy('id')
  return rows.map(({ id, name, content, author, createdAt }) => ({
    ...{ id, name },
    recipients: content.recipients.map((one) => one.name),
    by: describeName(author),
    at: createdAt.toUTC().toISO()!,
  }))
}
