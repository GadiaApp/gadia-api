import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { SchoolState } from '#contracts/absences'
import type { ExportedList } from '#contracts/exports'
import type { Grant } from '#contracts/rights'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import { countMonths, dayToName, listHalfDays } from '#services/attendance/half_day_board'
import type { Days } from '#services/attendance/marks'
import { namePupils } from '#services/attendance/pupils'
import { readAttendanceSettings } from '#services/attendance/settings'
import FamilyService from '#services/family_service'
import { byName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { type CellValue, writeSpreadsheet } from '#services/spreadsheet'

const STATE_NAMES: Record<SchoolState, string> = {
  open: 'À traiter',
  accepted: 'Acceptée',
  refused: 'Refusée',
}

/**
 * Nobody controls where a file goes: it never tells more than this about health
 */
const HEALTH = 'Santé'

export interface AbsenceExport {
  file: ExportedList
  grants: Grant[]
  rowCount: number
}

const writeDay = (day: string) => day.split('-').reverse().join('/')

const writeHour = (minute: number) =>
  `${Math.floor(minute / 60)} h ${String(minute % 60).padStart(2, '0')}`

/**
 * Lists of absences to open in a spreadsheet, without those of the own family
 */
export default class AbsenceExports {
  constructor(
    private rights: Rights,
    private days: Days,
    private client: QueryClientContract
  ) {}

  async absences(): Promise<AbsenceExport> {
    const rows = await this.findAbsences()
    const people = await this.name(rows)
    const reasons = await AbsenceReason.query({ client: this.client })
    const names = new Map(reasons.map((one) => [one.id, one.isHealth ? HEALTH : one.name]))
    const table = rows
      .map((row) => ({ row, pupil: people.get(row.pupilId)! }))
      .sort((one, other) => byName(one.pupil, other.pupil))
      .map(({ row, pupil }) => [
        ...[pupil.lastName, pupil.firstName, pupil.className],
        ...[writeDay(row.heldOn), writeHour(row.startMinute), writeHour(row.endMinute)],
        STATE_NAMES[row.schoolState],
        row.reasonId ? names.get(row.reasonId)! : null,
      ])
    const headers = ['Nom', 'Prénom', 'Classe', 'Date', 'Début', 'Fin', 'École', 'Motif']
    return this.finish('Absences', rows, [headers, ...table])
  }

  async halfDays(): Promise<AbsenceExport> {
    const rows = await this.findAbsences()
    const people = await this.name(rows)
    const rules = await readAttendanceSettings(this.client)
    const halvesOf = await listHalfDays([...people.keys()], this.days, rules, this.client)
    const table = [...people.values()].sort(byName).flatMap((pupil) =>
      countMonths(halvesOf(pupil.id), rules)
        .toReversed()
        .map(({ month, missed, unexcused, toCheck }) => [
          ...[pupil.lastName, pupil.firstName, pupil.className],
          month.split('-').reverse().join('/'),
          ...[missed.whole, missed.part, unexcused.whole, unexcused.part, toCheck],
        ])
    )
    const headers = [
      ...['Nom', 'Prénom', 'Classe', 'Mois'],
      ...['Demi-journées entières', 'Demi-journées en partie'],
      ...['Entières sans motif valable', 'En partie sans motif valable', 'À vérifier'],
    ]
    return this.finish('Demi-journees', rows, [headers, ...table])
  }

  private async findAbsences() {
    const family = await new FamilyService(this.client).relativesOf(this.rights.personId)
    return Absence.query({ client: this.client })
      .whereBetween('heldOn', [this.days.from, this.days.to])
      .whereNull('voidedAt')
      .whereNotIn('pupilId', [...family, this.rights.personId])
      .where(this.rights.pupils('attendance.handle', 'pupil_id') as any)
      .orderBy('heldOn')
      .orderBy('startMinute')
  }

  private name(rows: Absence[]) {
    const ids = rows.map(({ pupilId }) => pupilId)
    return namePupils(ids, dayToName(this.days), this.client)
  }

  private async finish(
    name: string,
    rows: Absence[],
    table: CellValue[][]
  ): Promise<AbsenceExport> {
    const { from, to } = this.days
    const ids = [...new Set(rows.map(({ pupilId }) => pupilId))]
    const used = await this.rights.explainAll('attendance.handle', ids, this.client)
    return {
      file: { fileName: `${name}-${from}-${to}.csv`, content: writeSpreadsheet(table) },
      grants: used.length > 0 ? used : this.rights.of('attendance.handle').slice(0, 1),
      rowCount: table.length - 1,
    }
  }
}
