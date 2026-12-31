/**
 * Where a request comes from
 */
export interface Source {
  address: string | null
  userAgent: string | null
}

export const SECURITY_EVENT_KINDS = [
  'signed_in',
  'sign_in_failed',
  'sign_in_blocked',
  'signed_out',
  'code_issued',
  'code_refused',
  'activated',
  'account_disabled',
  'account_enabled',
  'confidentiality_changed',
  'guardian_access_changed',
  'role_given',
  'role_ended',
  'password_changed',
  'password_refused',
  'sessions_closed',
  'mfa_added',
  'mfa_removed',
  'mfa_refused',
  'second_step_abandoned',
  'backup_codes_renewed',
  'backup_code_used',
  'recovery_email_changed',
  'calendar_opened',
  'calendar_removed',
  'password_link_sent',
  'password_reset',
  'teaching_given',
  'teaching_changed',
  'teaching_ended',
  'substitute_named',
  'right_lent',
  'right_returned',
  'setting_changed',
  'identity_provider_changed',
  'provider_linked',
  'provider_unlinked',
  'provider_signed_out',
  'sign_in_methods_changed',
  'school_changed',
  'display_linked',
  'display_changed',
  'display_switched',
  'display_removed',
  'display_message_written',
  'display_message_stopped',
  'alert_started',
  'alert_replaced',
  'alert_ended',
  'alert_model_changed',
] as const

export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number]

/**
 * Who does something, and from where. A command of the server has neither.
 */
export interface Author {
  actorId: string | null
  source: Source | null
}

export const SERVER: Author = { actorId: null, source: null }

export interface Target {
  kind:
    | 'pupil'
    | 'pupil_document'
    | 'withdrawn_message'
    | 'group'
    | 'list'
    | 'person'
    | 'setting'
    | 'log'
    | 'alerts'
    | 'structure'
    | 'course'
    | 'import'
    | 'timetable'
    | 'lesson'
    | 'absence'
    | 'incident'
    | 'booking'
    | 'display'
    | 'display_message'
    | 'alert'
  id: string | null
}
