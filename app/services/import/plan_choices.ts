import type { PlanDraft } from '#services/import/plan_draft'
import type { PeoplePlanner } from '#services/import/plan_people'
import type { StructurePlanner } from '#services/import/plan_structure'
import type { ImportRow, KnownPerson, Ref } from '#services/import/plan_types'
import { findLevel } from '#services/import/school_levels'
import { SubjectIndex } from '#services/import/subject_index'
import { readList } from '#services/import/values'

/**
 * As many as the screens accept
 */
const MOST_SUBJECTS = 6

interface Named {
  id: string
  name: string
}

/**
 * Two lists with the same subjects give the same text
 */
const plainList = (ids: string[]) => [...new Set(ids)].toSorted().join(' ')

const idsOf = (subjects: Named[]) => subjects.map(({ id }) => id)

/**
 * What the files say of the year to come: the level of each pupil, the subjects that they chose
 * and their options. A pupil without a class waits in a group of their level.
 */
export class ChoicePlanner {
  private readonly subjects: SubjectIndex
  private readonly byId: Map<string, string>
  private readonly seen = new Set<Ref>()

  constructor(
    private draft: PlanDraft,
    private structure: StructurePlanner,
    private people: PeoplePlanner
  ) {
    this.subjects = new SubjectIndex(draft.state.subjects)
    this.byId = new Map(draft.state.subjects.map(({ id, name }) => [id, name]))
  }

  plan(rows: ImportRow[]) {
    for (const row of rows) this.planRow(row)
  }

  private planRow(row: ImportRow) {
    const { draft } = this
    const { level: levelName = '', specialities = '', options = '' } = row.values
    const { speciality1 = '', speciality2 = '', speciality3 = '' } = row.values
    const label = this.people.labelOf(row)
    const refuse = (reason: string, value?: string) =>
      draft.refuse('choice', row, label, reason, value)
    if (row.isBroken) return refuse('LINE_BROKEN')
    if (draft.state.isLent) return refuse('NOT_LENT')
    const level = findLevel(levelName, draft.state.levels)
    if (!level) return refuse('LEVEL_UNKNOWN', levelName)

    const chosen = [...readList(specialities), speciality1, speciality2, speciality3]
    const electives = this.findAll(chosen.filter(Boolean), (name) => this.subjects.elective(name))
    const followed = this.findAll(readList(options), (name) => this.subjects.option(name))
    const unknown = electives.unknown ?? followed.unknown
    if (unknown) return refuse('SUBJECT_UNKNOWN', unknown)
    if (electives.found.length > MOST_SUBJECTS) return refuse('TOO_MANY_SUBJECTS')

    const pupil = this.people.findOrAdd('choice', row, () => this.openWaiting(row, level))
    if (!pupil) return
    if (this.seen.has(pupil.ref)) return refuse('DUPLICATE')
    this.seen.add(pupil.ref)
    if (draft.state.relatives.has(pupil.ref)) {
      draft.add({ subject: 'choice', action: 'note', reason: 'OWN_FAMILY', row, label })
      return
    }
    if (electives.found.length === 0 && this.people.levelOf(pupil.ref) !== level.id)
      this.people.join(pupil, this.openWaiting(row, level), row)
    this.write(row, pupil, level, electives.found, followed.found)
  }

  private write(
    row: ImportRow,
    pupil: KnownPerson,
    level: Named,
    electives: Named[],
    options: Named[]
  ) {
    const { draft } = this
    const { yearId, choices } = draft.state
    const known = choices.get(pupil.ref)
    const label = this.people.labelOf(row)
    const target = { subject: 'choice', ref: pupil.ref, label, row } as const
    const changes = draft.compare(target, [
      {
        field: 'subjects',
        rememberedAs: `choice ${yearId}`,
        file: electives.map(({ name }) => name),
        school: known?.levelId ? this.nameAll(known.subjectIds) : null,
        plainFile: electives.length > 0 ? `${level.id} ${plainList(idsOf(electives))}` : '',
        plainSchool: known?.levelId ? `${known.levelId} ${plainList(known.subjectIds)}` : '',
      },
      {
        field: 'options',
        rememberedAs: `options ${yearId}`,
        file: options.map(({ name }) => name),
        school: known?.optionIds ? this.nameAll(known.optionIds) : null,
        plainFile: plainList(idsOf(options)),
        plainSchool: plainList(known?.optionIds ?? []),
      },
    ])
    if (changes.length === 0) return
    const list = (subjects: Named[]) => subjects.map(({ id, name }) => ({ ref: id, name }))
    draft.add({
      ...target,
      action: known ? 'change' : 'add',
      values: {
        ...{ changes, level: level.name, levelRef: level.id },
        ...{ subjects: list(electives), options: list(options) },
      },
    })
  }

  private nameAll(ids: string[]) {
    return ids.map((id) => this.byId.get(id) ?? '').toSorted((a, b) => a.localeCompare(b, 'fr'))
  }

  private findAll(names: string[], find: (name: string) => Named | undefined) {
    const found = new Map<string, Named>()
    for (const name of names) {
      const subject = find(name)
      if (!subject) return { found: [], unknown: name }
      found.set(subject.id, subject)
    }
    return { found: [...found.values()] }
  }

  private openWaiting(row: ImportRow, level: Named) {
    return this.structure.openWaiting(row, level)
  }
}
