import vine from '@vinejs/vine'
import { REPAIR_SCOPES } from '#contracts/solver'
import { PREFERENCES, type Preference } from '#services/solver/preferences'
import { PROTECTED } from '#services/solver/protection'
import { RULE_FAMILIES } from '#services/solver/relaxing'
import { KEEPS } from '#services/solver/draft_check'
import { line } from '#validators/people'

const params = () => vine.object({ id: vine.string().uuid().toLowerCase() })
const level = () => vine.number({ strict: true }).withoutDecimals().range([0, 4])

export const newCalculationValidator = vine.create({
  params: params(),
  maxSeconds: vine.number({ strict: true }).withoutDecimals().range([10, 3600]),
  keeps: vine.enum(KEEPS),
  relaxed: vine.array(vine.enum(RULE_FAMILIES)).distinct().optional(),
  protects: vine.array(vine.enum(PROTECTED)).distinct().optional(),
  levels: vine.object(
    Object.fromEntries(PREFERENCES.map((code) => [code, level()])) as Record<
      Preference,
      ReturnType<typeof level>
    >
  ),
})

export const acceptanceValidator = vine.create({ params: params(), name: line(100) })

export const draftRepairValidator = vine.create({
  params: params(),
  scope: vine.enum(REPAIR_SCOPES),
})

export const solverChecksValidator = vine.create({
  params: params(),
  keeps: vine.enum(KEEPS).optional(),
  relaxed: vine.array(vine.enum(RULE_FAMILIES)).distinct().optional(),
  protects: vine.array(vine.enum(PROTECTED)).distinct().optional(),
})
