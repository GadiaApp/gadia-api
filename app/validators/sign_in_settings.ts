import vine from '@vinejs/vine'
import type { FieldContext } from '@vinejs/vine/types'
import { SPACES } from '#contracts/sign_in'

const MOST_PROVIDERS = 5

/**
 * Keeps an address as the provider writes it, with its path. Gadia never calls one
 * without https, nor one that holds a password.
 */
const issuer = vine.createRule((value: unknown, _: undefined, field: FieldContext) => {
  if (typeof value !== 'string') return
  const url = URL.canParse(value) ? new URL(value) : null
  const isPlain = url && !url.username && !url.password && !url.search && !url.hash
  if (!isPlain || url.protocol !== 'https:' || /[?#]|\/\.well-known(\/|$)/.test(value)) {
    field.report('The {{ field }} field must be an https address', 'issuer', field)
  }
})

const values = () => ({
  name: vine.string().trim().minLength(1).maxLength(60),
  ...keys(),
})

const keys = () => ({
  issuer: vine.string().trim().maxLength(300).use(issuer()),
  clientId: vine.string().trim().minLength(1).maxLength(200),
})

const secret = () => vine.string().trim().minLength(1).maxLength(1000)

export const newProviderValidator = vine.create({ ...values(), clientSecret: secret() })

export const providerValidator = vine.create({
  params: vine.object({ id: vine.string().uuid() }),
  ...values(),
  clientSecret: secret().optional(),
  isActive: vine.boolean({ strict: true }),
  instead: vine
    .array(vine.object({ role: vine.enum(SPACES), isGadiaAllowed: vine.boolean({ strict: true }) }))
    .distinct('role')
    .optional(),
})

export const providerCheckValidator = vine.create({
  id: vine.string().uuid().optional(),
  ...keys(),
  clientSecret: secret().optional(),
})

export const spacesValidator = vine.create({
  spaces: vine
    .array(
      vine.object({
        role: vine.enum(SPACES),
        isGadiaAllowed: vine.boolean({ strict: true }),
        providerIds: vine.array(vine.string().uuid()).distinct().maxLength(MOST_PROVIDERS),
        message: vine.string().trim().maxLength(500).nullable(),
      })
    )
    .fixedLength(SPACES.length)
    .distinct('role'),
})
