import { plain } from '#services/import/values'

interface Named {
  id: string
  name: string
}

const GRADES = [
  ['sixieme', '6eme', '6e'],
  ['cinquieme', '5eme', '5e'],
  ['quatrieme', '4eme', '4e'],
  ['troisieme', '3eme', '3e'],
  ['seconde', '2nde', '2de'],
  ['premiere', '1ere', '1re'],
  ['terminale', 'term', 'tle'],
]

const gradeOf = (name: string) =>
  GRADES.findIndex((words) => words.includes(plain(name).split(' ')[0]))

/**
 * Finds the level of a training such as "2NDE GENERALE ET TECHNO". Two levels
 * that could both fit give nothing: only the school knows.
 */
export function findLevel<Level extends Named>(training: string, levels: Level[]) {
  const same = levels.find(({ name }) => plain(name) === plain(training))
  if (same) return same
  const grade = gradeOf(training)
  const close = grade < 0 ? [] : levels.filter(({ name }) => gradeOf(name) === grade)
  return close.length === 1 ? close[0] : undefined
}

/**
 * The level that all the trainings of a class share
 */
export function findSharedLevel<Level extends Named>(trainings: string[], levels: Level[]) {
  const found = new Set(trainings.map((training) => findLevel(training, levels)))
  return found.size === 1 ? [...found][0] : undefined
}
