import { createHash } from 'node:crypto'
import type {
  Decisions,
  ImportRow,
  ItemAction,
  ItemSubject,
  Memory,
  PlanItem,
  Ref,
  SchoolState,
} from '#services/import/plan_types'

export interface Change {
  field: string
  from: unknown
  to: unknown
  ref?: Ref
}

interface Compared {
  field: string

  /**
   * Name in the memory, when the value only counts for a while
   */
  rememberedAs?: string

  /**
   * What the file says, and what the school has. Empty when there is nothing.
   */
  file: unknown
  school: unknown

  /**
   * The same value always gives the same text, however it is written
   */
  plainFile: string
  plainSchool: string
  ref?: Ref
}

interface NewItem {
  key?: string
  subject: ItemSubject
  action: ItemAction
  reason?: string
  row?: ImportRow
  ref?: Ref
  label: string
  values?: Record<string, unknown>
}

const digestOf = (field: string, value: string) =>
  createHash('sha256').update(`${field} ${value}`).digest('hex')

/**
 * The preview while it is being written
 */
export class PlanDraft {
  readonly items: PlanItem[] = []
  readonly memory: Memory = { values: [], numbers: [], teachers: [] }

  constructor(
    readonly state: SchoolState,
    private decisions: Decisions
  ) {}

  add({ key, subject, action, reason, row, ref, label, values = {} }: NewItem) {
    const place = row ? `${row.fileId}:${row.line}` : (ref ?? label)
    this.items.push({
      key: key ?? `${action}:${subject}:${place}`,
      subject,
      action,
      reason: reason ?? null,
      fileId: row?.fileId ?? null,
      line: row?.line ?? null,
      ref: ref ?? null,
      label,
      values,
    })
  }

  refuse(subject: ItemSubject, row: ImportRow, label: string, reason: string, value?: string) {
    const values = value === undefined ? {} : { value }
    this.add({ subject, action: 'error', reason, row, label, values })
  }

  decisionOn(key: string): string | null {
    return this.decisions.get(key) ?? null
  }

  /**
   * Finds what the file changes in a row of the school. An empty value of the
   * file never empties the school. A value that was changed on both sides is a
   * conflict, which the school wins unless somebody decides otherwise.
   */
  compare(
    { subject, ref, label, row }: { subject: ItemSubject; ref: Ref; label: string; row: ImportRow },
    fields: Compared[]
  ): Change[] {
    return fields.flatMap(({ field, rememberedAs = field, ref: target, ...values }) => {
      const { file, school, plainFile, plainSchool } = values
      if (plainFile === '') return []
      const digest = digestOf(rememberedAs, plainFile)
      const former = this.state.imported.get(`${ref} ${rememberedAs}`)
      this.memory.values.push({ ref, field: rememberedAs, digest })
      if (plainFile === plainSchool || former === digest) return []

      const change = { field, from: school, to: file, ...(target && { ref: target }) }
      const isUntouched = former
        ? former === digestOf(rememberedAs, plainSchool)
        : plainSchool === ''
      if (isUntouched) return [change]

      const key = `conflict:${ref}:${field}`
      const choice = this.decisionOn(key) === 'file' ? 'file' : 'school'
      const shown = { ...change, choice }
      this.add({ key, subject, action: 'conflict', reason: field, row, ref, label, values: shown })
      return choice === 'file' ? [change] : []
    })
  }

  /**
   * Remembers the values of a new row, to tell later who has changed them
   */
  remember(ref: Ref, values: Record<string, string>) {
    for (const [field, value] of Object.entries(values)) {
      if (value) this.memory.values.push({ ref, field, digest: digestOf(field, value) })
    }
  }
}
