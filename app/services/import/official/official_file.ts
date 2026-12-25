import { FileEmpty, FileWithoutOrigin } from '#exceptions/import_exceptions'
import type { OfficialKind } from '#services/import/official/closed_list'
import { findAll, readXml, textOf, type XmlNode } from '#services/import/official/xml_reader'

/**
 * What is counted in each file, to tell that it holds something
 */
const COUNTED: Record<OfficialKind, string[][]> = {
  sts: [['DONNEES', 'STRUCTURE', 'DIVISIONS', 'DIVISION']],
  siecle_nomenclature: [['DONNEES', 'MATIERES', 'MATIERE']],
  siecle_structures: [
    ['DONNEES', 'DIVISIONS', 'DIVISION'],
    ['DONNEES', 'STRUCTURE', 'DIVISIONS', 'DIVISION'],
  ],
  siecle_pupils: [['DONNEES', 'ELEVES', 'ELEVE']],
  siecle_guardians: [['DONNEES', 'RESPONSABLES', 'RESPONSABLE_ELEVE']],
}

export interface OfficialFile {
  kind: OfficialKind
  schoolCode: string

  /**
   * The one of September, such as 2026
   */
  year: number
  count: number
  root: XmlNode
}

/**
 * SIECLE writes them as texts, and STS-Web as attributes.
 */
function readOrigin(root: XmlNode) {
  const [parameters] = findAll(root, 'PARAMETRES')
  const [school] = findAll(root, 'PARAMETRES', 'UAJ')
  const [year] = findAll(root, 'PARAMETRES', 'ANNEE_SCOLAIRE')
  const schoolCode = (textOf(school, '@CODE') || textOf(parameters, 'UAJ')).toUpperCase()
  const start = /^\d{4}/.exec(textOf(year, '@ANNEE') || textOf(parameters, 'ANNEE_SCOLAIRE'))
  if (!/^\d{7}[A-Z]$/.test(schoolCode) || !start) throw new FileWithoutOrigin()
  return { schoolCode, year: Number(start[0]) }
}

/**
 * Recognizes a file by its content, whatever its name.
 */
export async function readOfficialFile(content: Uint8Array): Promise<OfficialFile> {
  const { kind, root } = await readXml(content)
  const origin = readOrigin(root)
  const count = COUNTED[kind].reduce((sum, path) => sum + findAll(root, ...path).length, 0)
  if (count === 0) throw new FileEmpty()
  return { kind, ...origin, count, root }
}
