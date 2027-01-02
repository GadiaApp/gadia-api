import vine from '@vinejs/vine'
import { PHOTO_RULES } from '#services/photos/name_match'
import { PHOTO_KINDS } from '#services/photos/photo_import'
import { personId } from '#validators/people'

const MOST_FILES = 5000

export const photoMatchValidator = vine.create({
  kind: vine.enum(PHOTO_KINDS),
  rule: vine.enum(PHOTO_RULES),
  names: vine.array(vine.string().maxLength(255)).minLength(1).maxLength(MOST_FILES),
})

export const photoPermissionValidator = vine.create({
  pupilIds: vine.array(personId()).distinct().minLength(1).maxLength(200),
  isAllowed: vine.boolean({ strict: true }),
})

export const childPhotoValidator = vine.create({
  params: vine.object({ id: personId() }),
  isAllowed: vine.boolean({ strict: true }),
})
