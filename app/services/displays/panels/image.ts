import vine from '@vinejs/vine'
import { definePanel } from '#services/displays/panel'
import { day } from '#validators/day'

const settings = vine.create({
  imageId: vine.string().uuid(),
  alt: vine.string().minLength(1).maxLength(200),
  heading: vine.string().maxLength(100).nullable(),
  text: vine.string().maxLength(280).nullable(),
  until: day().nullable(),
})

/**
 * Picture or poster, until its last day
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read({ imageId, alt, heading, text, until }, { school }) {
    const isOver = until !== null && until < school.day
    return {
      kind: 'image' as const,
      image: isOver ? null : { url: `/api/display-images/${imageId}`, alt, heading, text, until },
    }
  },
  isEmpty: ({ image }) => image === null,
  empty: { kind: 'image' as const, image: null },
})
