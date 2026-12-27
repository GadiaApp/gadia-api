import vine, { SimpleErrorReporter } from '@vinejs/vine'

/**
 * The most names or causes in a list. A longer one is refused without being read.
 * The solver gives up to a hundred causes of each kind.
 */
const MOST_NAMES = 10_000
const MOST_CAUSES = 3000

/**
 * Stops at the first mistake. Listing millions of them would take all the memory
 * of the instance, and nobody reads them.
 */
class FirstMistake extends SimpleErrorReporter {
  report(...mistake: Parameters<SimpleErrorReporter['report']>) {
    super.report(...mistake)
    throw this.createError()
  }
}

const count = () => vine.number({ strict: true }).withoutDecimals().min(0)
const code = () => vine.string().regex(/^[A-Za-z_]{1,60}$/)
const id = () => vine.string().uuid()

/**
 * What Gadia reads in the answers of the solver. The rest is left out.
 */
export const solverCapabilitiesValidator = vine.create({
  engineVersion: vine.string().maxLength(50),
  protocolVersions: vine.array(vine.string().maxLength(20)).maxLength(50),
  limits: vine.object({
    calculationSeconds: count(),
    repairMilliseconds: count(),
    requestBytes: count(),
    decompressedBytes: count(),
    sessions: count(),
    teachers: count(),
    groups: count(),
    profiles: count(),
    rooms: count(),
  }),
})

export const solverCheckValidator = vine.create({
  explanations: vine
    .array(
      vine.object({
        code: code(),
        proven: vine.boolean({ strict: true }),
        sessionIds: vine.array(id()).maxLength(MOST_NAMES),
        resourceIds: vine.array(id()).maxLength(MOST_NAMES),
        rules: vine.array(code()).maxLength(100),
        values: vine.object({ required: count(), available: count() }).nullable().optional(),
      })
    )
    .maxLength(MOST_CAUSES),
})

export const solverRefusalValidator = vine.create({
  code: code(),
  errors: vine.array(vine.object({ code: code() })).maxLength(1000),
})

for (const validator of [solverCapabilitiesValidator, solverCheckValidator, solverRefusalValidator])
  validator.errorReporter = () => new FirstMistake()
