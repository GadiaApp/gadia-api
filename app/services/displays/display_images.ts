import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import vine from '@vinejs/vine'
import { DisplayImageNotFound } from '#exceptions/display_exceptions'
import { ImageKindRefused } from '#exceptions/school_exceptions'
import DisplayImage from '#models/display_image'
import FileService from '#services/file_service'
import { imageTypeOf } from '#services/image_kind'

/**
 * Pictures of the displays
 */
export default class DisplayImages {
  constructor(private files = new FileService()) {}

  async add(content: Buffer, addedBy: string, trx: TransactionClientContract) {
    const contentType = imageTypeOf(content)
    if (!contentType) throw new ImageKindRefused()
    const file = await this.files.store(content, { name: 'display', contentType }, trx)
    return DisplayImage.create({ fileId: file.id, addedBy }, { client: trx })
  }

  async open(id: string) {
    const image = vine.helpers.isUUID(id)
      ? await DisplayImage.query().where({ id }).preload('file').first()
      : null
    if (!image) throw new DisplayImageNotFound()
    return { type: image.file.contentType, content: await this.files.read(image.fileId) }
  }

  /**
   * Removes those that no display shows since the day before: somebody can still
   * be composing a page with the others.
   */
  async purge(trx: TransactionClientContract, now = DateTime.now()) {
    const unused = await DisplayImage.query({ client: trx })
      .where('createdAt', '<', now.minus({ days: 1 }).toJSDate())
      .whereRaw(
        `not exists (select from display_panels p
          where p.kind = 'image' and p.settings ->> 'imageId' = display_images.id::text)`
      )
    for (const image of unused) {
      await image.delete()
      await this.files.remove(image.fileId, trx)
    }
    return unused.length
  }
}
