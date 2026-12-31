import type { MeasureType } from '#contracts/pupil_record'
import type Measure from '#models/measure'
import type { LetterValues } from '#services/letters/compose'
import { writeDay, writeTime } from '#services/letters/dates'

const NAMES: Record<MeasureType, string> = {
  apology: 'Excuse',
  work: 'Devoir supplémentaire',
  detention: 'Retenue',
  lesson_exclusion: 'Exclusion du cours',
  warning: 'Avertissement',
  reprimand: 'Blâme',
  community_service: 'Mesure de responsabilisation',
  class_exclusion: 'Exclusion temporaire de la classe',
  school_exclusion: 'Exclusion temporaire de l’établissement',
  expulsion: 'Exclusion définitive de l’établissement',
  access_ban: 'Interdiction d’accès à l’établissement, à titre conservatoire',
}

function writeDays({ startsOn, endsOn, startMinute, endMinute }: Measure) {
  if (!startsOn) return null
  if (startMinute !== null && endMinute !== null)
    return `Le ${writeDay(startsOn)}, de ${writeTime(startMinute)} à ${writeTime(endMinute)}`
  if (!endsOn) return `À partir du ${writeDay(startsOn)}`
  if (endsOn === startsOn) return `Le ${writeDay(startsOn)}`
  return `Du ${writeDay(startsOn)} au ${writeDay(endsOn)} inclus`
}

/**
 * What a letter says of a measure. The details are a list: a letter that has none leaves it out.
 */
export function describeForLetter(measure: Measure): LetterValues {
  const { type, reason, task, hours, givenOn, suspendedUntil, liftedOn } = measure
  const isWaiting = suspendedUntil && !liftedOn
  const details = [
    givenOn && `Décision du ${writeDay(givenOn)}`,
    writeDays(measure),
    hours && `Durée : ${hours} heure${hours > 1 ? 's' : ''}`,
    isWaiting &&
      `Avec sursis jusqu’au ${writeDay(suspendedUntil)} : elle n’est pas exécutée, sauf nouveau manquement`,
    task && `Travail à faire : ${task}`,
  ]
  return {
    mesure: NAMES[type],
    motif: reason,
    précisions: details.filter((line): line is string => Boolean(line)),
  }
}
