import { OtherSource } from '#exceptions/import_exceptions'
import { keyedHash } from '#services/secret'
import { writeSpreadsheet } from '#services/spreadsheet'

/**
 * What a file can bring, and the words that usually name each column. The words
 * are in French, as the files are. The first one is the header of the template.
 */
interface Field {
  names: string[]
  example: string
  isRequired?: true
}

const LAST_NAME: Field = {
  names: ['Nom', 'Nom de famille'],
  example: 'Colin',
  isRequired: true,
}
const FIRST_NAME: Field = {
  names: ['Prénom', 'Prénom 1'],
  example: 'Émile',
  isRequired: true,
}
const ORIGIN: Field = {
  names: ['Numéro', 'Identifiant', 'N°', 'Numéro interne'],
  example: '1204',
}
const CONTACT = {
  email: { names: ['E-mail', 'Mail', 'Courriel', 'Adresse e-mail'], example: 'colin@example.org' },
  phone: { names: ['Téléphone', 'Portable', 'Tél'], example: '01 99 00 12 34' },
}
const ADDRESS: Field = {
  names: ['Adresse', 'Adresse postale'],
  example: '3 rue Haute, 69000 Lyon',
}
const PUPIL = {
  pupilOrigin: { names: ['Numéro de l’élève', 'Identifiant élève'], example: '1204' },
  pupilLastName: { names: ['Nom de l’élève', 'Nom élève'], example: 'Colin' },
  pupilFirstName: { names: ['Prénom de l’élève', 'Prénom élève'], example: 'Émile' },
  pupilBirthDate: {
    names: ['Naissance de l’élève', 'Date de naissance de l’élève', 'Date de naissance élève'],
    example: '27/01/2011',
  },
}

const FIELDS = {
  groups: {
    name: { names: ['Classe ou groupe', 'Libellé'], example: '2de B', isRequired: true },
    groupKind: { names: ['Sorte', 'Type'], example: 'Classe', isRequired: true },
    level: { names: ['Niveau'], example: 'Seconde' },
  },
  pupils: {
    lastName: LAST_NAME,
    firstName: FIRST_NAME,
    birthDate: {
      names: ['Date de naissance', 'Né(e) le', 'Né le', 'Naissance'],
      example: '27/01/2011',
      isRequired: true,
    },
    usageName: { names: ['Nom d’usage'], example: 'Colin' },
    nationalNumber: {
      names: ['INE', 'Identifiant national', 'Numéro national'],
      example: '123456789AB',
    },
    birthPlace: { names: ['Lieu de naissance', 'Commune de naissance'], example: 'Lyon' },
    className: { names: ['Classe', 'Division'], example: '2de B' },
    groupNames: { names: ['Groupes', 'Groupe'], example: 'Espagnol 2de 1' },
    ...CONTACT,
    address: ADDRESS,
    origin: ORIGIN,
  },
  guardians: {
    lastName: LAST_NAME,
    firstName: { ...FIRST_NAME, example: 'Sylvie' },
    ...PUPIL,
    access: { names: ['Accès', 'Niveau d’accès'], example: 'Accès complet' },
    ...CONTACT,
    address: ADDRESS,
    origin: { ...ORIGIN, example: '5310' },
  },
  teachers: {
    lastName: { ...LAST_NAME, example: 'Faure' },
    firstName: { ...FIRST_NAME, example: 'Hélène' },
    subjects: { names: ['Matières', 'Matière', 'Discipline'], example: 'Anglais' },
    staffNumber: { names: ['NUMEN'], example: '12A3456789BCD' },
    ...CONTACT,
    origin: { ...ORIGIN, example: '87' },
  },
  memberships: {
    ...PUPIL,
    group: { names: ['Groupe', 'Nom du groupe'], example: 'Espagnol 2de 1', isRequired: true },
  },
  courses: {
    subject: { names: ['Matière', 'Discipline'], example: 'Anglais', isRequired: true },
    place: {
      names: ['Classe ou groupe', 'Classe', 'Division', 'Groupe'],
      example: '2de B',
      isRequired: true,
    },
    teacher: { names: ['Professeur', 'Enseignant'], example: 'Faure Hélène' },
    hours: { names: ['Durée', 'Heures', 'Durée par semaine'], example: '3' },
  },
  rooms: {
    name: { names: ['Salle', 'Nom de la salle'], example: 'B201', isRequired: true },
    site: { names: ['Site', 'Bâtiment'], example: 'Site principal' },
    types: { names: ['Types', 'Type de salle'], example: 'Salle de cours' },
    capacity: { names: ['Capacité', 'Places'], example: '35' },
  },
  lessons: {
    subject: { names: ['Matière', 'Discipline'], example: 'Anglais', isRequired: true },
    place: {
      names: ['Classe ou groupe', 'Classe', 'Division', 'Groupe'],
      example: '2de B',
      isRequired: true,
    },
    teacher: { names: ['Professeur', 'Enseignant'], example: 'Faure Hélène' },
    weekday: { names: ['Jour'], example: 'Lundi', isRequired: true },
    start: { names: ['Heure', 'Heure de début', 'Début'], example: '8h', isRequired: true },
    length: { names: ['Durée'], example: '1h' },
    weeks: { names: ['Semaine', 'Semaines', 'Fréquence'], example: 'Toutes' },
    rooms: { names: ['Salle', 'Salles'], example: 'B201' },
  },
  choices: {
    lastName: LAST_NAME,
    firstName: FIRST_NAME,
    birthDate: {
      names: ['Date de naissance', 'Né(e) le', 'Né le', 'Naissance'],
      example: '27/01/2011',
      isRequired: true,
    },
    level: {
      names: ['Niveau de la rentrée', 'Niveau', 'MEF'],
      example: 'Première',
      isRequired: true,
    },
    training: { names: ['Formation', 'Voie', 'Série'], example: 'Générale' },
    specialities: {
      names: ['Spécialités', 'Vœux', 'Vœux de spécialités'],
      example: 'Maths, Physique-chimie, SVT',
    },
    speciality1: { names: ['Spécialité 1', 'Spé 1'], example: '' },
    speciality2: { names: ['Spécialité 2', 'Spé 2'], example: '' },
    speciality3: { names: ['Spécialité 3', 'Spé 3'], example: '' },
    options: { names: ['Options', 'Options et langues'], example: 'Latin, Espagnol' },
    nationalNumber: {
      names: ['INE', 'Identifiant national', 'Numéro national'],
      example: '1204567890A',
    },
    origin: ORIGIN,
  },
} satisfies Record<string, Record<string, Field>>

export type ImportKind = keyof typeof FIELDS
export const IMPORT_KINDS = Object.keys(FIELDS) as ImportKind[]

/**
 * What a CSV file is about. Official files have no columns to choose.
 */
export function csvKindOf({ kind }: { kind: string }): ImportKind {
  const found = IMPORT_KINDS.find((one) => one === kind)
  if (!found) throw new OtherSource()
  return found
}

/**
 * A pupil is found by number, or by name and birth date
 */
const PUPIL_NAMES = ['pupilLastName', 'pupilFirstName', 'pupilBirthDate']

/**
 * The field of each column, or null when it is not imported
 */
export type Columns = (string | null)[]

export interface ColumnMistake {
  code: 'E_COLUMN_MISSING' | 'E_COLUMN_TWICE' | 'E_COLUMN_UNKNOWN'
  fields: string[]
}

const fieldsOf = (kind: ImportKind) => Object.entries<Field>(FIELDS[kind])

export const describeFields = (kind: ImportKind) =>
  fieldsOf(kind).map(([field, { isRequired = false }]) => ({ field, isRequired }))

/**
 * "Né(e) le" and "NE(E) LE" are the same header
 */
export const plainHeader = (header: string) =>
  header
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, ' ')
    .trim()

const KNOWN_HEADERS = new Set(
  IMPORT_KINDS.flatMap((kind) => fieldsOf(kind).flatMap(([, { names }]) => names.map(plainHeader)))
)

/**
 * Tells a real header from the first line of a file without headers.
 */
export const isKnownHeader = (header: string) => KNOWN_HEADERS.has(plainHeader(header))

/**
 * What is kept of a header to recognize it next time. A file without headers
 * starts with a person, whose name must not stay here.
 */
export const headerKey = (kind: ImportKind, header: string) =>
  keyedHash('import-header', `${kind} ${plainHeader(header)}`)

/**
 * What the school chose last time for each header, by key
 */
export type KnownColumns = ReadonlyMap<string, string | null>

function match(headers: string[], kind: ImportKind, known: KnownColumns) {
  const fields = fieldsOf(kind)
  const free = new Set(fields.map(([field]) => field))
  return headers.map((header) => {
    const plain = plainHeader(header)
    const key = headerKey(kind, header)
    const found = known.has(key)
      ? known.get(key)
      : fields.find(([, { names }]) => names.some((name) => plainHeader(name) === plain))?.[0]
    if (!found || !free.delete(found)) return null
    return found
  })
}

/**
 * Proposes what the file is about, and the field of each column.
 */
export function suggest(
  headers: string[],
  chosen?: ImportKind,
  known: KnownColumns = new Map()
): { kind: ImportKind; columns: Columns } {
  const candidates = (chosen ? [chosen] : IMPORT_KINDS).map((kind) => {
    const columns = match(headers, kind, known)
    const mistakes = findMistake(kind, columns)?.fields.length ?? 0
    return { kind, columns, mistakes, found: columns.filter(Boolean).length }
  })
  candidates.sort((a, b) => a.mistakes - b.mistakes || b.found - a.found)
  const [{ kind, columns }] = candidates
  return { kind, columns }
}

/**
 * Tells why the columns are not enough to read the file, or null.
 */
export function findMistake(kind: ImportKind, columns: Columns): ColumnMistake | null {
  const fields = fieldsOf(kind)
  const used = columns.filter((field) => field !== null)
  const unknown = used.filter((field) => !fields.some(([name]) => name === field))
  if (unknown.length > 0) return { code: 'E_COLUMN_UNKNOWN', fields: unknown }

  const twice = used.filter((field, index) => used.indexOf(field) !== index)
  if (twice.length > 0) return { code: 'E_COLUMN_TWICE', fields: [...new Set(twice)] }

  const required = fields.filter(([, { isRequired }]) => isRequired).map(([field]) => field)
  const needsPupil = 'pupilOrigin' in FIELDS[kind] && !used.includes('pupilOrigin')
  const missing = [...required, ...(needsPupil ? PUPIL_NAMES : [])].filter(
    (field) => !used.includes(field)
  )
  return missing.length > 0 ? { code: 'E_COLUMN_MISSING', fields: missing } : null
}

/**
 * A file with one example, that Excel opens with its accents.
 */
export function templateOf(kind: ImportKind) {
  const fields = fieldsOf(kind).map(([, field]) => field)
  return writeSpreadsheet([
    fields.map(({ names }) => names[0]),
    fields.map(({ example }) => example),
  ])
}
