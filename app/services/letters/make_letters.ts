import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { LetterContent, LetterKind } from '#contracts/letters'
import type { Action, Grant } from '#contracts/rights'
import { RecipientsChanged } from '#exceptions/attendance_exceptions'
import { LetterIncomplete } from '#exceptions/letter_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import { MeasureNotFound, MeasureStateRefused } from '#exceptions/record_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import type Absence from '#models/absence'
import Guardianship from '#models/guardianship'
import Letter from '#models/letter'
import LetterTemplate from '#models/letter_template'
import Measure from '#models/measure'
import SchoolSettings from '#models/school_settings'
import { lockPupils } from '#services/absences/refresh'
import { type AbsenceSeen, openSeen } from '#services/absences/seen_absences'
import { countMonths, daysOfMonth, listHalfDays } from '#services/attendance/half_day_board'
import { namePupils } from '#services/attendance/pupils'
import { readAttendanceSettings } from '#services/attendance/settings'
import { activeOn, today } from '#services/calendar'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import { fillBody, fillLine, type LetterValues } from '#services/letters/compose'
import { writeDay, writeMonth, writeTime } from '#services/letters/dates'
import { describeForLetter } from '#services/letters/measure_text'
import { groupHouseholds, type Household } from '#services/letters/households'
import { byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { lockRow } from '#services/structure_change'

export interface LetterRequest {
  templateId: string

  /**
   * For a letter about absences: the pupils are theirs
   */
  absences?: AbsenceSeen[]
  pupilIds?: string[]
  month?: string
  meeting?: { day: string; minute: number; place: string }

  /**
   * For a letter about a punishment or a sanction: the pupil is its own
   */
  measureId?: string
}

interface Opened {
  pupilIds: string[]
  absences: Absence[]
  used: Map<string, Grant>
  measure?: Measure
}

interface Planned {
  pupilId: string
  absences: Absence[]
  household: Household
  content: LetterContent
}

const nameOf = (person: Parameters<typeof describeName>[0]) => {
  const { firstName, lastName } = describeName(person)
  return `${firstName} ${lastName}`
}

const linesOf = (text: string | null) => (text ? text.split('\n').map((line) => line.trim()) : [])

/** "lundi 5 octobre 2026, de 8 h 00 à 8 h 55" */
const describe = ({ heldOn, startMinute, endMinute }: Absence) =>
  `${writeDay(heldOn)}, de ${writeTime(startMinute)} à ${writeTime(endMinute)}`

const inOrder = (one: Absence, other: Absence) =>
  one.heldOn.localeCompare(other.heldOn) || one.startMinute - other.startMinute

const halfDays = (count: number, rest = '') => `${count} demi-journée${count > 1 ? 's' : ''}${rest}`

/**
 * Letters about some pupils, all of them or none. Nobody writes to their own family.
 */
export default class LetterMaker {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Tells what would be written and to whom, and writes nothing. No address is given: only what
   * is missing.
   */
  async preview(request: LetterRequest) {
    const { planned, used, alone } = await this.plan(request)
    return {
      used,
      content: {
        letters: planned.map(({ pupilId, household, content }) => ({
          pupil: alone.names.get(pupilId)!,
          recipients: content.recipients,
          missingAddress: household.missing,
          subject: content.subject,
          blocks: content.blocks,
        })),
        withoutRecipient: alone.pupilIds.map((id) => alone.names.get(id)!).sort(byName),
      },
    }
  }

  /**
   * Makes the letters for the recipients that somebody has read before: a parent can have gained
   * or lost their access since.
   */
  async make(request: LetterRequest, recipients: string[]) {
    const { planned, used, template, measure } = await this.plan(request)
    const found = new Set(planned.flatMap(({ content }) => content.recipients.map(({ id }) => id)))
    if (
      found.size === 0 ||
      found.size !== recipients.length ||
      !recipients.every((id) => found.has(id))
    )
      throw new RecipientsChanged()
    const batchId = randomUUID()
    const letters = await Letter.createMany(
      planned.map(({ pupilId, content }) => ({
        ...{ batchId, pupilId, content },
        authorId: this.rights.personId,
        name: template.name,
        measureId: measure?.id ?? null,
      })),
      { client: this.trx }
    )
    const links = letters.flatMap(({ id }, index) =>
      planned[index].absences.map((absence) => ({ letter_id: id, absence_id: absence.id }))
    )
    if (links.length > 0) await this.trx.table('letter_absences').multiInsert(links)
    const written = new Set(planned.flatMap(({ absences }) => absences))
    for (const row of written) await row.merge({ version: row.version + 1 }).save()
    const reached = new Set(planned.map(({ pupilId }) => pupilId))
    return { batchId, used: new Map([...used].filter(([pupilId]) => reached.has(pupilId))) }
  }

  private async plan(request: LetterRequest) {
    const template = await lockRow(LetterTemplate, request.templateId, this.trx)
    const { pupilIds, absences, used, measure } = await this.open(template.kind, request)
    const names = await namePupils(pupilIds, today(), this.trx)
    const settings = await SchoolSettings.first({ client: this.trx })
    const school = settings?.name ?? ''
    const householdsOf = await this.findHouseholds(pupilIds)
    const valuesOf = measure
      ? () => describeForLetter(measure)
      : await this.readValues(template.kind, request, absences, pupilIds)
    const absencesOf = groupBy(absences, ({ pupilId }) => pupilId)

    const planned: Planned[] = pupilIds
      .toSorted((one, other) => byName(names.get(one)!, names.get(other)!))
      .flatMap((pupilId) => {
        const { firstName, lastName, className } = names.get(pupilId)!
        const values: LetterValues = {
          ...valuesOf(pupilId),
          élève: `${firstName} ${lastName}`,
          classe: className ?? 'sans classe',
          établissement: school,
        }
        return householdsOf(pupilId).map((household) => ({
          ...{ pupilId, household },
          absences: absencesOf(pupilId),
          content: {
            ...{ school, letterhead: linesOf(settings?.letterhead ?? null) },
            date: `Le ${writeDay(today())}`,
            recipients: household.recipients,
            address: household.address,
            subject: fillLine(template.subject, values),
            blocks: fillBody(template.body, values),
          },
        }))
      })
    const alone = {
      names,
      pupilIds: pupilIds.filter((id) => householdsOf(id).length === 0),
    }
    return { planned, used, template, alone, measure }
  }

  private async open(kind: LetterKind, request: LetterRequest): Promise<Opened> {
    if (kind === 'absences') {
      if (!request.absences) throw new LetterIncomplete()
      const { rows, used } = await openSeen(request.absences, this.rights, this.trx)
      return { pupilIds: [...used.keys()], absences: rows.toSorted(inOrder), used }
    }
    if (kind === 'measure') return this.openMeasure(request.measureId)
    const pupilIds = request.pupilIds ?? []
    const isComplete = kind === 'threshold' ? request.month : request.meeting
    if (pupilIds.length === 0 || !isComplete) throw new LetterIncomplete()
    await lockPupils(pupilIds, this.trx)
    const used = await openForLetters(pupilIds, this.rights, this.trx)
    return { pupilIds, absences: [], used }
  }

  /**
   * A letter leaves once the measure is decided, and not while it is kept from the family
   */
  private async openMeasure(id: string | undefined): Promise<Opened> {
    if (!id) throw new LetterIncomplete()
    const known = await Measure.find(id, { client: this.trx })
    if (!known) throw new MeasureNotFound()
    const pupilIds = [known.pupilId]
    await lockPupils(pupilIds, this.trx)
    const grant = await this.rights.explain('record.handle', known.pupilId, this.trx)
    if (!grant) throw new MeasureNotFound()
    const used = await openForLetters(pupilIds, this.rights, this.trx, 'record.handle')
    const measure = await Measure.find(id, { client: this.trx })
    if (!measure) throw new MeasureNotFound()
    if (!measure.shownFrom || measure.state === 'cancelled') throw new MeasureStateRefused()
    return { pupilIds, absences: [], used, measure }
  }

  private async findHouseholds(pupilIds: string[]) {
    const links = await activeOn(
      Guardianship.query({ client: this.trx })
        .whereIn('pupilId', pupilIds)
        .where('access', 'full')
        .preload('guardian'),
      today()
    )
    const linksOf = groupBy(links, ({ pupilId }) => pupilId)
    return (pupilId: string) =>
      groupHouseholds(
        linksOf(pupilId)
          .map(({ guardian }) => guardian)
          .toSorted((one, other) => byName(describeName(one), describeName(other)))
          .map((guardian) => ({
            id: guardian.id,
            name: nameOf(guardian),
            postalAddress: guardian.postalAddress,
            isContactConfidential: guardian.isContactConfidential,
          }))
      )
  }

  private async readValues(
    kind: LetterKind,
    { month, meeting }: LetterRequest,
    absences: Absence[],
    pupilIds: string[]
  ): Promise<(pupilId: string) => LetterValues> {
    if (kind === 'absences') {
      const absencesOf = groupBy(absences, ({ pupilId }) => pupilId)
      return (pupilId) => ({ absences: absencesOf(pupilId).map(describe) })
    }
    if (kind === 'summons' && meeting) {
      const { day, minute, place } = meeting
      return () => ({ jour: writeDay(day), heure: writeTime(minute), lieu: place })
    }
    const rules = await readAttendanceSettings(this.trx)
    const halvesOf = await listHalfDays(pupilIds, daysOfMonth(month!), rules, this.trx)
    return (pupilId) => {
      const [counts] = countMonths(halvesOf(pupilId), rules)
      const { whole, part } = counts?.unexcused ?? { whole: 0, part: 0 }
      const text =
        whole > 0 && part > 0
          ? `${halfDays(whole)} et une partie de ${part} autre${part > 1 ? 's' : ''}`
          : whole > 0 || part === 0
            ? halfDays(whole)
            : `une partie de ${halfDays(part)}`
      return { 'mois': writeMonth(month!), 'demi-journées': text }
    }
  }
}

/**
 * Checks that somebody handles all these pupils, and none of their own family
 */
export async function openForLetters(
  pupilIds: string[],
  rights: Rights,
  trx?: TransactionClientContract,
  action: Action = 'attendance.handle'
) {
  const used = await rights.explainEach(action, pupilIds, trx)
  if (used.size < pupilIds.length) throw new PupilNotFound()
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  const relative = pupilIds.find((id) => id === rights.personId || family.has(id))
  if (relative) throw new OwnFamily(relative)
  return used
}
