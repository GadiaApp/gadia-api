import type { OrientationStage } from '#contracts/orientation'

export interface Requested {
  stage: OrientationStage
  rank: number
  levelId: string
  trainingId: string | null
  subjectIds: string[]
}

export interface KnownTraining {
  id: string
  levelId: string
  hasElectives: boolean
}

/**
 * What counts for the groups and the classes, among all that is known of a pupil: the decision of
 * the school, or else the first final request, or else the first intention. The electives are those
 * of the best request for this training. Null when nothing is known.
 */
export function findResult(
  requests: Requested[],
  decidedId: string | null,
  trainings: Map<string, KnownTraining>
) {
  const ranked = requests.toSorted((a, b) => a.rank - b.rank)
  const finals = ranked.filter(({ stage }) => stage === 'final')
  const counted = finals.length > 0 ? finals : ranked
  const request = decidedId
    ? counted.find(({ trainingId }) => trainingId === decidedId)
    : counted.at(0)
  const training = trainings.get(decidedId ?? request?.trainingId ?? '')
  const levelId = training?.levelId ?? request?.levelId
  if (!levelId) return null
  const hasElectives = training?.hasElectives ?? true
  return {
    levelId,
    trainingId: training?.id ?? null,
    subjectIds: hasElectives ? (request?.subjectIds ?? []) : [],
  }
}
