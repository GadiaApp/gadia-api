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

export const linkValidator = vine.create({
  login: login(),
  code: code().optional().requiredIfMissing('password'),
  password: password().optional().requiredIfMissing('code'),
  secondCode: code().optional(),
})

/**
 * Named by the standard
 */
export const noticeValidator = vine.create({ logout_token: vine.string().maxLength(10_000) })

export const deviceValidator = vine.create({ isPersonal: vine.boolean({ strict: true }) })

export const secondStepValidator = vine.create({ code: code() })

export const proofValidator = vine.create({
  code: code().optional(),
  printedCode: code().optional(),
  password: password().optional(),
})

export const passwordChangeValidator = vine.create({
  currentPassword: password(),
  newPassword: password(),
})
