import vine, { SimpleErrorReporter } from '@vinejs/vine'
import { SOLVER_OUTCOMES } from '#contracts/solver'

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
  rules: vine.array(code()).maxLength(200).optional(),
  preferences: vine.array(vine.object({ code: code(), weight: count() })).maxLength(100),
  protections: vine.array(code()).maxLength(20).optional(),
  preparations: vine.array(code()).maxLength(20).optional(),
})

const explanations = () =>
  vine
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
    .maxLength(MOST_CAUSES)

export const solverCheckValidator = vine.create({ explanations: explanations() })

export const solverProgressValidator = vine.create({
  status: vine.enum(['queued', 'running', 'finished', 'failed'] as const),
  stage: vine.string().maxLength(60).nullable().optional(),
  best: vine.object({ unplacedCount: count() }).nullable().optional(),
})

const placements = () =>
  vine
    .array(
      vine.object({
        sessionId: id(),
        dayId: id(),
        firstSlot: count().max(127),
        weekIds: vine.array(id()).minLength(1).maxLength(2),
        roomId: id().nullable().optional(),
      })
    )
    .maxLength(MOST_NAMES)

export const solverResultValidator = vine.create({
  outcome: vine.enum(SOLVER_OUTCOMES),
  placements: placements(),
  explanations: explanations(),
})

export const solverRepairValidator = vine.create({
  proposals: vine.array(vine.object({ placements: placements() })).maxLength(3),
})

export const solverElectivesValidator = vine.create({
  groups: vine
    .array(vine.object({ subjectId: id(), block: count().max(5) }))
    .maxLength(MOST_CAUSES),
  shares: vine
    .array(
      vine.object({
        choiceId: id(),
        size: count().min(1),
        groups: vine.array(count()).maxLength(6),
      })
    )
    .maxLength(MOST_NAMES),
})

export const solverClassesValidator = vine.create({
  placements: vine.array(vine.object({ studentId: id(), classId: id() })).maxLength(MOST_NAMES),
})

export const solverRefusalValidator = vine.create({
  code: code(),
  errors: vine.array(vine.object({ code: code() })).maxLength(1000),
})

for (const validator of [
  solverCapabilitiesValidator,
  solverCheckValidator,
  solverProgressValidator,
  solverResultValidator,
  solverRepairValidator,
  solverElectivesValidator,
  solverClassesValidator,
  solverRefusalValidator,
])
  validator.errorReporter = () => new FirstMistake()
