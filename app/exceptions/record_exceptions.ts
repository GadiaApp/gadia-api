import { Exception } from '@adonisjs/core/exceptions'

export class IncidentNotFound extends Exception {
  static status = 404
  static code = 'E_INCIDENT_NOT_FOUND'
  static message = 'This incident does not exist, or is out of reach'
}

export class IncidentKindRefused extends Exception {
  static status = 422
  static code = 'E_INCIDENT_KIND'
  static message = 'The school does not use this kind of incident'
}

export class MeasureNotFound extends Exception {
  static status = 404
  static code = 'E_MEASURE_NOT_FOUND'
  static message = 'This measure does not exist, or is out of reach'
}

/**
 * The hours, the days or the decider do not go with this type of measure
 */
export class MeasureInvalid extends Exception {
  static status = 422
  static code = 'E_MEASURE_INVALID'
  static message = 'Something is missing for this measure, or does not go with it'
}

/**
 * A punishment is given by anybody at work, a sanction is decided by the head of the school
 */
export class MeasureStateRefused extends Exception {
  static status = 409
  static code = 'E_MEASURE_STATE'
  static message = 'This measure cannot be changed this way any more'
}

/**
 * A family would learn who else was there
 */
export class NamesAnotherPupil extends Exception {
  static status = 422
  static code = 'E_NAMES_PUPIL'
  static message = 'This text names another pupil of the incident, and a family would read it'
}

/**
 * A measure came from this incident: the pupil has to stay in it
 */
export class PersonHasMeasure extends Exception {
  static status = 409
  static code = 'E_PERSON_HAS_MEASURE'
  static message = 'A pupil who has a measure from this incident cannot leave it'
}

export class PupilBusy extends Exception {
  static status = 409
  static code = 'E_PUPIL_BUSY'
  static message = 'The pupil has a lesson or another detention at this hour'
}

export class DetentionRoomTaken extends Exception {
  static status = 409
  static code = 'E_DETENTION_ROOM'
  static message = 'This room is used, kept or closed at this hour'
}

export class SupervisorBusy extends Exception {
  static status = 409
  static code = 'E_SUPERVISOR_BUSY'
  static message = 'The person who watches over the detention is taken at this hour'
}

export class EntryNotFound extends Exception {
  static status = 404
  static code = 'E_ENTRY_NOT_FOUND'
  static message = 'This word of the notebook does not exist, or is out of reach'
}

/**
 * The family has already read it: only the school life changes it
 */
export class AlreadyShown extends Exception {
  static status = 409
  static code = 'E_ALREADY_SHOWN'
  static message = 'The family can already read this'
}

export class PlanNotFound extends Exception {
  static status = 404
  static code = 'E_PLAN_NOT_FOUND'
  static message = 'These adjustments do not exist, or are out of reach'
}
