import type { SchoolState } from '#services/import/plan_types'
import { plain } from '#services/import/values'

type KnownSubject = SchoolState['subjects'][number]

/**
 * Short ways to write the usual subjects, in the words of the schools
 */
const SHORT_NAMES: Record<string, string> = {
  'maths': 'mathematiques',
  'math': 'mathematiques',
  'pc': 'physique chimie',
  'svt': 'sciences de la vie et de la terre',
  'ses': 'sciences economiques et sociales',
  'si': 'sciences de l ingenieur',
  'nsi': 'numerique et sciences informatiques',
  'hggsp': 'histoire geographie geopolitique et sciences politiques',
  'hlp': 'humanites litterature et philosophie',
  'amc': 'llcer anglais monde contemporain',
  'anglais monde contemporain': 'llcer anglais monde contemporain',
}

const PREFIX = /^(?:specialite|spe|option|opt) /

/**
 * "Spé SVT" and "Sciences de la vie et de la Terre" give the same text.
 */
function spell(text: string) {
  const words = plain(text)
    .replace(PREFIX, '')
    .replace(/^llce /, 'llcer ')
  return SHORT_NAMES[words] ?? words
}

/**
 * Its name can say so before the school has marked it
 */
const isElective = (subject: KnownSubject) =>
  subject.isElective || /^(?:specialite|spe) /.test(plain(subject.name))

/**
 * Finds the subjects that a pupil chooses. A name can be that of an elective and of a subject that
 * everybody has: each column looks for its own sort first. It never creates a subject.
 */
export class SubjectIndex {
  private readonly electives = new Map<string, KnownSubject>()
  private readonly others = new Map<string, KnownSubject>()
  private readonly byId: Map<string, KnownSubject>

  constructor(subjects: KnownSubject[]) {
    this.byId = new Map(subjects.map((subject) => [subject.id, subject]))
    const exact = (subject: KnownSubject) =>
      [subject.code ?? '', subject.name, subject.shortName].map(plain)
    const close = ({ name, shortName }: KnownSubject) => [name, shortName].map(spell)
    for (const wordsOf of [exact, close])
      for (const subject of subjects) {
        const own = isElective(subject) ? this.electives : this.others
        for (const word of wordsOf(subject)) if (word && !own.has(word)) own.set(word, subject)
      }
  }

  elective = (name: string) => this.find(name, [this.electives, this.others])
  option = (name: string) => this.find(name, [this.others, this.electives])

  private find(name: string, indexes: Map<string, KnownSubject>[]) {
    for (const index of indexes) {
      const found = index.get(plain(name)) ?? index.get(spell(name))
      if (found) return this.wholeOf(found)
    }
    return undefined
  }

  /**
   * A part is never chosen alone: its whole is
   */
  private wholeOf(subject: KnownSubject) {
    return (subject.wholeId && this.byId.get(subject.wholeId)) || subject
  }
}
