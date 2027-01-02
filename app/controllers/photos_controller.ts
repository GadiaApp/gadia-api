import type { HttpContext } from '@adonisjs/core/http'
import { PhotoTooLarge } from '#exceptions/photo_exceptions'
import { GroupNotFound, PupilNotFound } from '#exceptions/rights_exceptions'
import Person from '#models/person'
import Photo from '#models/photo'
import GroupDirectory from '#services/group_directory'
import { changePeople } from '#services/managed_change'
import PhotoAlbum from '#services/photos/album'
import { matchPhotos } from '#services/photos/photo_import'
import { readUpload } from '#services/upload'
import { idValidator } from '#validators/id'
import {
  childPhotoValidator,
  photoMatchValidator,
  photoPermissionValidator,
} from '#validators/photos'

const MOST_BYTES = 200 * 1024

/**
 * Photos of the pupils and of the staff. They are inside the answers, which nobody keeps: a photo
 * has no address that somebody else could open.
 */
export default class PhotosController {
  /**
   * The pupils of a class or group, by name, with their photos
   */
  async group({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const grant = await rights.explainGroup('photo.view', params.id, true)
    const target = { kind: 'group' as const, id: params.id }
    if (!grant) {
      accessed(target, [])
      throw new GroupNotFound()
    }
    const { name, pupils } = await new GroupDirectory(rights).read(params.id)
    const ids = pupils.map(({ id }) => id)
    const shown = await rights.explainEach('photo.view', ids)
    accessed(target, [...new Set([grant, ...shown.values()])])
    const photos = await new PhotoAlbum(rights).open([...shown.keys()])
    return {
      name,
      pupils: pupils.map(({ id, firstName, lastName }) => ({
        ...{ id, firstName, lastName },
        photo: photos.get(id) ?? null,
      })),
    }
  }

  async pupil({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const grant = await rights.explain('photo.view', params.id)
    accessed({ kind: 'pupil', id: params.id }, grant ? [grant] : [])
    if (!grant) throw new PupilNotFound()
    const canChange = (await rights.explain('photo.change', params.id)) !== null
    const { isPhotoAllowed } = await Person.findOrFail(params.id)
    const photos = await new PhotoAlbum(rights).open([params.id])
    return {
      photo: photos.get(params.id) ?? null,
      canChange,
      isAllowed: canChange ? isPhotoAllowed : null,
    }
  }

  async put(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { content } = await readUpload(ctx, 'photo', MOST_BYTES, PhotoTooLarge)
    await changePeople(ctx, async (trx) => {
      const grants = await new PhotoAlbum(ctx.signedIn.rights).put(params.id, content, trx)
      await ctx.changed(trx, { kind: 'person', id: params.id }, grants)
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changePeople(ctx, async (trx) => {
      const grants = await new PhotoAlbum(ctx.signedIn.rights).remove(params.id, trx)
      await ctx.changed(trx, { kind: 'person', id: params.id }, grants)
    })
    return null
  }

  async match({ request, signedIn: { rights }, accessed }: HttpContext) {
    const asked = await request.validateUsing(photoMatchValidator)
    accessed({ kind: 'list', id: null }, rights.of('photo.import'))
    return matchPhotos(asked, rights)
  }

  async allow(ctx: HttpContext) {
    const { pupilIds, isAllowed } = await ctx.request.validateUsing(photoPermissionValidator)
    await changePeople(ctx, async (trx) => {
      const album = new PhotoAlbum(ctx.signedIn.rights)
      const grants = await album.allow('photo.change', pupilIds, isAllowed, trx)
      await ctx.changed(trx, { kind: 'list', id: null }, grants)
    })
    return null
  }

  /**
   * What a guardian reads before they decide. They know whether there is a photo, without it.
   */
  async child({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const grant = await rights.explain('photo.allow', params.id)
    accessed({ kind: 'pupil', id: params.id }, grant ? [grant] : [])
    if (!grant) throw new PupilNotFound()
    const { isPhotoAllowed } = await Person.findOrFail(params.id)
    return {
      isAllowed: isPhotoAllowed,
      hasPhoto: (await Photo.findBy({ personId: params.id })) !== null,
    }
  }

  async allowChild(ctx: HttpContext) {
    const { params, isAllowed } = await ctx.request.validateUsing(childPhotoValidator)
    await changePeople(ctx, async (trx) => {
      const album = new PhotoAlbum(ctx.signedIn.rights)
      const grants = await album.allow('photo.allow', [params.id], isAllowed, trx)
      await ctx.changed(trx, { kind: 'pupil', id: params.id }, grants)
    })
    return null
  }
}
