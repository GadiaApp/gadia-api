import vine from '@vinejs/vine'
import { definePanel } from '#services/displays/panel'

const settings = vine.create({})

/**
 * Current messages of the display, wherever else they show
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read(_settings, { messages }) {
    return {
      kind: 'messages' as const,
      messages: messages
        .filter(({ place }) => place !== 'urgent')
        .map(({ id, title, text, endsAt }) => ({ id, title, text, endsAt })),
    }
  },
  isEmpty: ({ messages }) => messages.length === 0,
  empty: { kind: 'messages' as const, messages: [] },
})
