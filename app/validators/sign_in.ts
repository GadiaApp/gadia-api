import vine from '@vinejs/vine'

/**
 * Wide limits: they only keep huge texts away. The rules of a new password are
 * those of PasswordService.
 */
const login = () => vine.string().maxLength(200)
const code = () => vine.string().maxLength(100)
const password = () => vine.string().maxLength(1000)

export const signInValidator = vine.create({
  login: login(),
  password: password(),
  isShared: vine.boolean({ strict: true }).optional(),
})

export const codeValidator = vine.create({ login: login(), code: code() })

export const activationValidator = vine.create({
  login: login(),
  code: code(),
  password: password(),
  isShared: vine.boolean({ strict: true }).optional(),
})

export const passwordChangeValidator = vine.create({
  currentPassword: password(),
  newPassword: password(),
})

/**
 * PostgreSQL writes the identifiers in lowercase
 */
export const sessionIdValidator = vine.create({
  params: vine.object({ id: vine.string().uuid().toLowerCase() }),
})
