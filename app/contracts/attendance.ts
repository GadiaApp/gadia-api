export const ATTENDANCE_STATES = ['present', 'absent', 'late', 'exempted'] as const
export type AttendanceState = (typeof ATTENDANCE_STATES)[number]

/**
 * Where a pupil goes during a lesson
 */
export const EXIT_PLACES = ['school_life', 'infirmary', 'excluded'] as const
export type ExitPlace = (typeof EXIT_PLACES)[number]

export interface Exit {
  to: ExitPlace
  minute: number
  returnMinute: number | null
}

/**
 * What is known of a pupil in a lesson. A late one can also go out.
 */
export interface Noted {
  state: AttendanceState
  lateMinutes: number | null
  exit: Exit | null
}

export interface PupilEntry extends Noted {
  pupilId: string

  /**
   * Version that the person had on the screen, 0 when nothing was noted yet
   */
  seen: number
}

/**
 * One sending of a device. Its identifier is made there, so that sending it again
 * changes nothing.
 */
export interface Sending {
  id: string
  deviceTime: string
}

export interface SendingOutcome {
  /**
   * Pupils whom somebody else had noted in the meantime: this note stays
   */
  kept: string[]

  /**
   * Pupils who are not in the lesson, or whom somebody else has to note
   */
  ignored: string[]
}
