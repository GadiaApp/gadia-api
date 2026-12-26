import { today } from '#services/calendar'
import type { OfficialKind } from '#services/import/official/closed_list'
import { childrenOf, findAll, textOf, type XmlNode } from '#services/import/official/xml_reader'
import { townName } from '#services/import/official/towns'
import type { ImportRow, SheetKind, Sheets } from '#services/import/plan_types'
import { readBirthDate, readNationalNumber, readStaffNumber } from '#services/import/values'

export interface OfficialTree {
  id: string
  kind: OfficialKind
  root: XmlNode
}

type Values = Record<string, string>

const TEACHER = 'ENS'
const MOST_GROUPS = 100
const CLASS = 'Classe'
const GROUP = 'Groupe'
const PLACES = [
  { list: 'DIVISIONS', item: 'DIVISION', groupKind: CLASS },
  { list: 'GROUPES', item: 'GROUPE', groupKind: GROUP },
]
const LANGUAGE_RANK = /\s+LV\s?[1-4AB]$/i

const joinWords = (...parts: string[]) => parts.filter(Boolean).join(' ')

/**
 * "ANGLAIS LV1" and "ANGLAIS LV2" are one subject, which is written "Anglais".
 */
export function subjectName(label: string) {
  const name = label.replaceAll(/\s+/g, ' ').trim().replace(LANGUAGE_RANK, '')
  const isShouted = name.length > 4 && name === name.toUpperCase()
  return isShouted ? name[0] + name.slice(1).toLowerCase() : name
}

const teacherNumber = (node: XmlNode) => joinWords(textOf(node, '@TYPE'), textOf(node, '@ID'))

/**
 * The rows of the files, each of them numbered in its own list
 */
class RowList {
  readonly sheets: Sheets = {}

  add(kind: SheetKind, fileId: string, values: Values) {
    const rows: ImportRow[] = (this.sheets[kind] ??= [])
    rows.push({ fileId, line: rows.length + 1, values })
  }
}

/**
 * Turns the official files into the rows that a CSV import gives, so that both
 * are compared and written in the same way.
 */
export function toSheets(files: OfficialTree[]): Sheets {
  return new OfficialRows(files).read()
}

class OfficialRows {
  private rows = new RowList()
  private byKind: Map<OfficialKind, OfficialTree>
  private subjects = new Map<string, string>()

  constructor(files: OfficialTree[]) {
    this.byKind = new Map(files.map((file) => [file.kind, file]))
  }

  read(): Sheets {
    this.readSubjects()
    this.readPlaces()
    this.readPupils()
    this.readGuardians()
    this.readTeachers()
    this.readCourses()
    return this.rows.sheets
  }

  private all(kind: OfficialKind, ...path: string[]) {
    const file = this.byKind.get(kind)
    return file ? findAll(file.root, ...path) : []
  }

  private idOf(kind: OfficialKind) {
    return this.byKind.get(kind)?.id ?? kind
  }

  /**
   * Classes and groups, with the file that names them. SIECLE can put them one
   * level deeper.
   */
  private listPlaces(kind: OfficialKind) {
    return PLACES.flatMap(({ list, item, groupKind }) =>
      [
        ...this.all(kind, 'DONNEES', 'STRUCTURE', list, item),
        ...this.all(kind, 'DONNEES', list, item),
      ].map((node) => ({ node, groupKind, code: textOf(node, '@CODE') }))
    )
  }

  /**
   * Only the subjects that are taught: the national list has hundreds of them.
   */
  private readSubjects() {
    const taught = new Set(
      this.listPlaces('sts').flatMap(({ node }) =>
        findAll(node, 'SERVICES', 'SERVICE').map((service) => textOf(service, '@CODE_MATIERE'))
      )
    )
    const lists = [
      ['sts', this.all('sts', 'NOMENCLATURES', 'MATIERES', 'MATIERE')],
      ['siecle_nomenclature', this.all('siecle_nomenclature', 'DONNEES', 'MATIERES', 'MATIERE')],
    ] as const
    for (const [kind, nodes] of lists) {
      for (const node of nodes) {
        const code = textOf(node, '@CODE') || textOf(node, '@CODE_MATIERE')
        const label =
          textOf(node, 'LIBELLE_EDITION') ||
          textOf(node, 'LIBELLE_LONG') ||
          textOf(node, 'LIBELLE_COURT')
        const name = subjectName(label)
        if (!name || !taught.has(code) || this.subjects.has(code)) continue
        this.subjects.set(code, name)
        this.rows.add('subjects', this.idOf(kind), { code, name })
      }
    }
  }

  /**
   * The same class is in several files: the first one that names it wins, and
   * the classes of the pupils complete them.
   */
  private readPlaces() {
    const trainings = new Map(
      this.all('siecle_nomenclature', 'DONNEES', 'MEFS', 'MEF').map((node) => [
        textOf(node, '@CODE_MEF'),
        textOf(node, 'LIBELLE_LONG') || textOf(node, 'FORMATION'),
      ])
    )
    const places = new Map<string, { fileId: string; values: Values }>()
    const add = (kind: OfficialKind, groupKind: string, code: string, more: Values = {}) => {
      if (!code) return
      const key = `${groupKind} ${code}`
      const known = places.get(key)
      const filled = Object.entries(more).filter(([, value]) => value !== '')
      const values = { name: code, groupKind, ...Object.fromEntries(filled), ...known?.values }
      places.set(key, { fileId: known?.fileId ?? this.idOf(kind), values })
    }
    for (const kind of ['sts', 'siecle_structures'] as const) {
      for (const { node, groupKind, code } of this.listPlaces(kind)) {
        const names = findAll(node, 'MEFS_APPARTENANCE', 'MEF_APPARTENANCE')
          .map((training) => trainings.get(textOf(training, '@CODE')) ?? '')
          .filter(Boolean)
        const training = [...new Set(names)].join('\n')
        add(kind, groupKind, code, { longName: textOf(node, 'LIBELLE_LONG'), training })
      }
    }
    for (const node of this.all('siecle_pupils', 'DONNEES', 'STRUCTURES', 'STRUCTURES_ELEVE')) {
      for (const place of childrenOf(node, 'STRUCTURE')) {
        const groupKind = textOf(place, 'TYPE_STRUCTURE') === 'D' ? CLASS : GROUP
        add('siecle_pupils', groupKind, textOf(place, 'CODE_STRUCTURE'))
      }
    }
    for (const { fileId, values } of places.values()) this.rows.add('groups', fileId, values)
  }

  private readPupils() {
    const addresses = this.readAddresses('siecle_pupils')
    const places = new Map(
      this.all('siecle_pupils', 'DONNEES', 'STRUCTURES', 'STRUCTURES_ELEVE').map((node) => [
        textOf(node, '@ELEVE_ID'),
        childrenOf(node, 'STRUCTURE'),
      ])
    )
    const seen = new Set<string>()
    for (const node of this.all('siecle_pupils', 'DONNEES', 'ELEVES', 'ELEVE')) {
      const origin = textOf(node, '@ELEVE_ID')
      const birthDate = textOf(node, 'DATE_NAISS')
      const listed = seen.has(origin) ? [] : (places.get(origin) ?? [])
      seen.add(origin)
      const codesOf = (isClass: boolean) =>
        [
          ...new Set(
            listed
              .filter((place) => (textOf(place, 'TYPE_STRUCTURE') === 'D') === isClass)
              .map((place) => textOf(place, 'CODE_STRUCTURE'))
          ),
        ].slice(0, MOST_GROUPS)
      this.rows.add('pupils', this.idOf('siecle_pupils'), {
        ...describePerson(node, addresses),
        origin,
        birthDate,
        nationalNumber: readNationalNumber(textOf(node, 'ID_NATIONAL')) ?? '',
        birthPlace:
          textOf(node, 'VILLE_NAISS') ||
          townName(textOf(node, 'CODE_COMMUNE_INSEE_NAISS'), readBirthDate(birthDate, today())),
        className: codesOf(true)[0] ?? '',
        groupNames: codesOf(false).join('\n'),
        leftOn: textOf(node, 'DATE_SORTIE'),
      })
    }
  }

  private readGuardians() {
    const addresses = this.readAddresses('siecle_guardians')
    const people = new Map(
      this.all('siecle_guardians', 'DONNEES', 'PERSONNES', 'PERSONNE').map((node) => [
        textOf(node, '@PERSONNE_ID'),
        node,
      ])
    )
    const path = ['DONNEES', 'RESPONSABLES', 'RESPONSABLE_ELEVE']
    for (const link of this.all('siecle_guardians', ...path)) {
      const origin = textOf(link, 'PERSONNE_ID')
      this.rows.add('guardians', this.idOf('siecle_guardians'), {
        ...describePerson(people.get(origin), addresses),
        origin,
        pupilOrigin: textOf(link, 'ELEVE_ID'),
        access: isLegalGuardian(link) ? 'Accès complet' : 'Aucun accès',
      })
    }
  }

  private readAddresses(kind: OfficialKind) {
    return new Map(
      this.all(kind, 'DONNEES', 'ADRESSES', 'ADRESSE').map((node) => [
        textOf(node, '@ADRESSE_ID'),
        writeAddress(node),
      ])
    )
  }

  /**
   * The file also lists those who do not teach: they are left aside, unless a
   * course names them.
   */
  private readTeachers() {
    const taught = new Map<string, Set<string>>()
    for (const { node } of this.listPlaces('sts')) {
      for (const service of findAll(node, 'SERVICES', 'SERVICE')) {
        const code = textOf(service, '@CODE_MATIERE')
        for (const teacher of findAll(service, 'ENSEIGNANTS', 'ENSEIGNANT')) {
          const number = teacherNumber(teacher)
          const codes = taught.get(number) ?? new Set()
          if (this.subjects.has(code)) codes.add(code)
          taught.set(number, codes)
        }
      }
    }
    for (const node of this.all('sts', 'DONNEES', 'INDIVIDUS', 'INDIVIDU')) {
      const origin = teacherNumber(node)
      if (textOf(node, 'FONCTION') !== TEACHER && !taught.has(origin)) continue
      const { lastName, firstName, usageName } = describePerson(node)
      this.rows.add('teachers', this.idOf('sts'), {
        lastName,
        firstName,
        usageName,
        origin,
        staffNumber: readStaffNumber(textOf(node, 'NUMEN')) ?? '',
        subjects: [...(taught.get(origin) ?? [])].join('\n'),
      })
      taught.delete(origin)
      for (const place of findAll(node, 'PROFS_PRINC', 'PROF_PRINC')) {
        const teacher = joinWords(firstName, lastName)
        const className = textOf(place, 'CODE_STRUCTURE')
        this.rows.add('headTeachers', this.idOf('sts'), {
          teacher,
          teacherOrigin: origin,
          className,
        })
      }
    }
  }

  /**
   * One row for each teacher of a course, and one for a course without any
   */
  private readCourses() {
    const names = new Map(
      this.all('sts', 'DONNEES', 'INDIVIDUS', 'INDIVIDU').map((node) => {
        const { firstName, lastName } = describePerson(node)
        return [teacherNumber(node), joinWords(firstName, lastName)]
      })
    )
    for (const { node, groupKind, code: place } of this.listPlaces('sts')) {
      for (const service of findAll(node, 'SERVICES', 'SERVICE')) {
        const code = textOf(service, '@CODE_MATIERE')
        const subject = this.subjects.has(code) ? code : ''
        const numbers = findAll(service, 'ENSEIGNANTS', 'ENSEIGNANT').map(teacherNumber)
        for (const teacherOrigin of numbers.length > 0 ? numbers : ['']) {
          const teacher = teacherOrigin && (names.get(teacherOrigin) || teacherOrigin)
          const values = { subject, place, groupKind, teacher, teacherOrigin }
          this.rows.add('courses', this.idOf('sts'), values)
        }
      }
    }
  }
}

function describePerson(node: XmlNode | undefined, addresses?: ReadonlyMap<string, string>) {
  const usageName = textOf(node, 'NOM_USAGE')
  const lastName =
    textOf(node, 'NOM_DE_FAMILLE') ||
    textOf(node, 'NOM_PATRONYMIQUE') ||
    textOf(node, 'NOM') ||
    usageName
  return {
    lastName,
    firstName: textOf(node, 'PRENOM'),
    usageName: usageName === lastName ? '' : usageName,
    email: textOf(node, 'MEL'),
    phone: textOf(node, 'TEL_PORTABLE') || textOf(node, 'TEL_PERSONNEL'),
    address: addresses?.get(textOf(node, 'ADRESSE_ID')) ?? '',
  }
}

function writeAddress(node: XmlNode) {
  const lines = [1, 2, 3, 4].map((line) => textOf(node, `LIGNE${line}_ADRESSE`))
  const town = textOf(node, 'LIBELLE_POSTAL') || textOf(node, 'COMMUNE_ETRANGERE')
  const country = textOf(node, 'LL_PAYS')
  const isAbroad = country !== '' && country.toUpperCase() !== 'FRANCE'
  const last = joinWords(textOf(node, 'CODE_POSTAL'), town)
  return [...lines, last, isAbroad ? country : ''].filter(Boolean).join('\n')
}

/**
 * The older files have one mark for the two legal guardians, "1" or "2". The
 * other one is only read when it is missing.
 */
function isLegalGuardian(link: XmlNode) {
  const legal = textOf(link, 'RESP_LEGAL')
  return legal ? legal === '1' || legal === '2' : textOf(link, 'NIVEAU_RESPONSABILITE') === '1'
}
