import vine from '@vinejs/vine'
import {
  DECIDERS,
  ENTRY_KINDS,
  HEAD_DECISIONS,
  INCIDENT_PARTS,
  INCIDENT_STATES,
  MEASURE_TYPES,
  MEASURE_VIEWS,
  OUTCOMES,
  PLAN_TYPES,
  PUBLICATIONS,
  PUNISHMENTS,
} from '#contracts/pupil_record'
import { day, isWithinYear } from '#validators/day'
import { line, paragraph } from '#validators/people'

const MOST_PEOPLE = 50
const MOST_PUPILS = 200
const MOST_ADJUSTMENTS = 30
const EARLIEST_PUBLICATION = 7 * 60
const LATEST_PUBLICATION = 20 * 60 - 1

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const flag = () => vine.boolean({ strict: true })
const whole = (least: number, most: number) =>
  vine.number({ strict: true }).withoutDecimals().range([least, most])
const version = () => vine.number({ strict: true }).withoutDecimals().min(1)

export const incidentKindValidator = vine.create({ name: line(100) })

export const incidentKindChangeValidator = vine.create({
  params: params(),
  name: line(100).optional(),
  isWithdrawn: flag().optional(),
})

/**
 * Null shows what is new at once
 */
export const publicationValidator = vine.create({
  publicationMinute: whole(EARLIEST_PUBLICATION, LATEST_PUBLICATION).nullable(),
})

const people = () =>
  vine
    .array(vine.object({ pupilId: id(), part: vine.enum(INCIDENT_PARTS) }))
    .maxLength(MOST_PEOPLE)
    .distinct('pupilId')

export const incidentValidator = vine.create({
  kindId: id(),
  happenedOn: day(),
  minute: whole(0, 1439).nullable().optional(),
  place: line(100).nullable().optional(),
  facts: paragraph(3000),
  people: people(),
  occurrenceId: id().nullable().optional(),
})

export const incidentHandlingValidator = vine.create({
  params: params(),
  version: version(),
  kindId: id().optional(),
  people: people().optional(),
  state: vine.enum(INCIDENT_STATES).optional(),
  notes: paragraph(3000).nullable().optional(),
  answer: paragraph(500).nullable().optional(),
})

export const incidentListValidator = vine.create({
  state: vine.enum(INCIDENT_STATES).optional(),
})

const details = () => ({
  reason: paragraph(1000),
  task: paragraph(1000).nullable().optional(),
  startsOn: day().nullable().optional(),
  endsOn: day().nullable().optional(),
  startMinute: whole(0, 1439).nullable().optional(),
  endMinute: whole(1, 1440).nullable().optional(),
  roomId: id().nullable().optional(),
  supervisorId: id().nullable().optional(),
  hours: whole(1, 20).nullable().optional(),
  decidedBy: vine.enum(DECIDERS).nullable().optional(),
  heardOn: day().nullable().optional(),
  suspendedUntil: day().nullable().optional(),
})

const origin = () => ({
  pupilId: id(),
  incidentId: id().nullable().optional(),
  occurrenceId: id().nullable().optional(),
})

export const punishmentValidator = vine.create({
  ...origin(),
  ...details(),
  type: vine.enum(PUNISHMENTS),
  publication: vine.enum(PUBLICATIONS).optional(),
})

export const decisionValidator = vine.create({
  ...origin(),
  ...details(),
  type: vine.enum(HEAD_DECISIONS),
})

export const measureChangeValidator = vine.create({
  params: params(),
  version: version(),
  ...details(),
  type: vine.enum(MEASURE_TYPES),
})

export const measureListValidator = vine.create({ view: vine.enum(MEASURE_VIEWS).optional() })

export const versionValidator = vine.create({ params: params(), version: version() })

export const outcomeValidator = vine.create({
  params: params(),
  version: version(),
  outcome: vine.enum(OUTCOMES),
})

export const showValidator = vine.create({
  params: params(),
  version: version(),
  publication: vine.enum(PUBLICATIONS),
})

export const pronouncementValidator = vine.create({
  params: params(),
  version: version(),
  decidedBy: vine.enum(DECIDERS),
  publication: vine.enum(PUBLICATIONS),
})

export const liftingValidator = vine.create({
  params: params(),
  version: version(),
  startsOn: day().nullable().optional(),
  endsOn: day().nullable().optional(),
})

export const detentionDayValidator = vine.create({ params: vine.object({ day: day() }) })

const word = () => ({
  kind: vine.enum(ENTRY_KINDS),
  text: paragraph(1000),
  needsSignature: flag(),
})

export const newEntriesValidator = vine.create({
  pupilIds: vine.array(id()).minLength(1).maxLength(MOST_PUPILS).distinct(),
  ...word(),
  publication: vine.enum(PUBLICATIONS).optional(),
})

export const entryChangeValidator = vine.create({
  params: params(),
  version: version(),
  ...word(),
})

export const signatureValidator = vine.create({
  kind: vine.enum(['measure', 'entry'] as const),
  id: id(),
  version: version(),
})

const plan = () => ({
  type: vine.enum(PLAN_TYPES),
  startsOn: day(),
  endsOn: day().use(isWithinYear('startsOn')),
  agreedOn: day().nullable(),
  adjustments: vine.array(line(200)).minLength(1).maxLength(MOST_ADJUSTMENTS).distinct(),
})

export const newPlanValidator = vine.create({ pupilId: id(), ...plan() })

export const planChangeValidator = vine.create({
  params: params(),
  version: version(),
  ...plan(),
})
