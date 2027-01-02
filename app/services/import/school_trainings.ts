import { plain } from '#services/import/values'

interface KnownTraining {
  name: string
  shortName: string | null
}

const PREFIX = /^(voie|serie|bac|baccalaureat) /

const wordsOf = ({ name, shortName }: KnownTraining) =>
  [plain(name), plain(shortName ?? '')].filter(Boolean)

/**
 * The training that a column of its own names: "STI2D", "série STL", "1STL" or "voie générale"
 */
export function findTraining<Training extends KnownTraining>(text: string, trainings: Training[]) {
  const wanted = [plain(text), plain(text).replace(PREFIX, '')]
  return trainings.find((one) => wordsOf(one).some((word) => wanted.includes(word)))
}

/**
 * The training inside the name of a level, such as "PREMIERE STI2D" in the files of the ministry.
 * Two that could both fit give nothing.
 */
export function findTrainingWithin<Training extends KnownTraining>(
  level: string,
  trainings: Training[]
) {
  const text = ` ${plain(level)} `
  const found = trainings.filter((one) => wordsOf(one).some((word) => text.includes(` ${word} `)))
  return found.length === 1 ? found[0] : undefined
}
