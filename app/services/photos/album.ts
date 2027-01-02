import { buffer } from 'node:stream/consumers'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import db from '@adonisjs/lucid/services/db'
import type { Action, Grant } from '#contracts/rights'
import { PersonOutOfReach } from '#exceptions/management_exceptions'
import { PhotoNotAllowed, PhotoRefused } from '#exceptions/photo_exceptions'
import Person from '#models/person'
import Photo from '#models/photo'
import FileService from '#services/file_service'
import { cleanJpeg } from '#services/photos/jpeg'
import type { Rights } from '#services/rights_service'
import { workersAmong } from '#services/role_service'

/**
 * Size of every photo, the one of an identity photo. The browser has already cut it.
 */
const SIZE = { width: 350, height: 450 }

/**
 * Photos of the pupils and of the staff
 */
export default class PhotoAlbum {
  constructor(
    private rights: Rights,
    private client: QueryClientContract = db.connection(),
    private files = new FileService()
  ) {}

  /**
   * Gives the photos of these people, ready to show. Who has none and who refuses it are missing:
   * nothing tells them apart. The caller has checked who can see them.
   */
  async open(personIds: string[]): Promise<Map<string, string>> {
    const photos = await Photo.query({ client: this.client })
      .whereIn('personId', personIds)
      .whereIn('personId', Person.query().where('isPhotoAllowed', true).select('id'))
    const opened = await Promise.all(
      photos.map(async ({ personId, fileId }): Promise<[string, string]> => {
        const content = await buffer(await this.files.read(fileId))
        return [personId, `data:image/jpeg;base64,${content.toString('base64')}`]
      })
    )
    return new Map(opened)
  }

  /**
   * Puts a photo in the place of the former one
   */
  async put(personId: string, content: Buffer, trx: TransactionClientContract): Promise<Grant[]> {
    const image = cleanJpeg(content)
    if (image?.width !== SIZE.width || image.height !== SIZE.height) throw new PhotoRefused()
    const grants = await this.lock(personId, trx)
    const person = await Person.findOrFail(personId, { client: trx })
    if (!person.isPhotoAllowed) throw new PhotoNotAllowed()
    await this.erase([personId], trx)
    const info = { name: 'photo', contentType: 'image/jpeg' }
    const file = await this.files.store(image.content, info, trx)
    await Photo.create({ personId, fileId: file.id }, { client: trx })
    return grants
  }

  async remove(personId: string, trx: TransactionClientContract): Promise<Grant[]> {
    const grants = await this.lock(personId, trx)
    await this.erase([personId], trx)
    return grants
  }

  /**
   * Writes whether the school can use the photos of these pupils. A refusal erases them.
   */
  async allow(
    action: Extract<Action, 'photo.allow' | 'photo.change'>,
    pupilIds: string[],
    isPhotoAllowed: boolean,
    trx: TransactionClientContract
  ): Promise<Grant[]> {
    const people = () => Person.query({ client: trx }).whereIn('id', pupilIds)
    await people().orderBy('id').forUpdate()
    const grants = await this.rights.explainEach(action, pupilIds, trx)
    const missing = pupilIds.find((id) => !grants.has(id))
    if (missing) throw new PersonOutOfReach(missing)
    await people().update({ isPhotoAllowed })
    if (!isPhotoAllowed) await this.erase(pupilIds, trx)
    return [...new Set(grants.values())]
  }

  /**
   * Locks a person whose photo can be changed: a pupil, or somebody who works at the school.
   */
  private async lock(id: string, trx: TransactionClientContract): Promise<Grant[]> {
    await Person.query({ client: trx }).where({ id }).forUpdate()
    const grant = await this.rights.explain('photo.change', id, trx)
    if (grant) return [grant]
    const workers = await workersAmong([id], this.rights.day, trx)
    const overStaff = workers.has(id) ? this.rights.of('photo.import').slice(0, 1) : []
    if (overStaff.length === 0) throw new PersonOutOfReach(id)
    return overStaff
  }

  private async erase(personIds: string[], trx: TransactionClientContract) {
    const photos = await Photo.query({ client: trx }).whereIn('personId', personIds)
    for (const photo of photos) {
      await photo.delete()
      await this.files.remove(photo.fileId, trx)
    }
  }
}
