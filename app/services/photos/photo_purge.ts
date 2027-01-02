import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Photo from '#models/photo'
import { schoolTime } from '#services/calendar'
import FileService from '#services/file_service'
import { isFollowed } from '#services/pupil_scope'
import { workersAmong } from '#services/role_service'

/**
 * Time to make the classes of a new year before the photos of those who stay would go
 */
const KEPT_FOR = { months: 3 }

/**
 * Erases the photos of those who have left the school
 */
export async function purgePhotos(now: DateTime = DateTime.now()): Promise<number> {
  const { day } = schoolTime(undefined, now)
  const limit = DateTime.fromISO(day).minus(KEPT_FOR).toISODate()!
  return db.transaction(async (trx) => {
    const photos = await Photo.query({ client: trx }).whereRaw(
      `not ${isFollowed('photos.person_id', '?')}`,
      [limit]
    )
    const workers = await workersAmong(
      photos.map(({ personId }) => personId),
      limit,
      trx
    )
    const old = photos.filter(({ personId }) => !workers.has(personId))
    for (const photo of old) {
      await photo.delete()
      await new FileService().remove(photo.fileId, trx)
    }
    return old.length
  })
}
