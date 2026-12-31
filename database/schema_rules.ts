import type { SchemaRules } from '@adonisjs/lucid/types/schema_generator'

/**
 * Tables that nobody reads through a model: those of the tools, and the links
 * between two rows.
 */
export const TABLES_WITHOUT_MODEL = [
  'activation_codes',
  'alert_deliveries',
  'alert_model_displays',
  'backup_codes',
  'course_groups',
  'display_message_targets',
  'email_checks',
  'import_columns',
  'import_decisions',
  'imported_values',
  'incident_people',
  'known_devices',
  'lesson_groups',
  'lesson_link_members',
  'lesson_rooms',
  'lesson_teachers',
  'login_attempts',
  'logout_receipts',
  'occurrence_groups',
  'occurrence_replaced_teachers',
  'occurrence_rooms',
  'occurrence_teachers',
  'password_resets',
  'person_origins',
  'queue_jobs',
  'queue_schedules',
  'rate_limits',
  'room_type_links',
  'right_settings',
  'sign_in_requests',
  'space_providers',
  'space_settings',
  'staff_role_levels',
  'subject_teachers',
  'term_plan_levels',
  'transit_service_days',
  'unfinished_sign_ins',
]

const PLAIN = { baseModel: { name: 'BaseModel', source: '@adonisjs/lucid/orm' } }

/**
 * How the columns of the database become the ones of "database/schema.ts". The
 * identifiers are UUIDs, and a day is a text such as "2026-09-01". What a model
 * hides or encrypts is written in the model.
 */
export default {
  baseModel: { name: 'UuidModel', source: '#models/uuid_model' },
  types: {
    date: {
      tsType: 'string',
      imports: [{ source: '#models/day_column', namedImports: ['dayColumn'] }],
      decorators: [{ name: '@dayColumn' }],
    },
  },
  tables: {
    data_accesses: PLAIN,
    delegation_actions: PLAIN,
    former_occurrences: PLAIN,
    security_events: PLAIN,
    sessions: PLAIN,
    stored_files: PLAIN,
  },
} satisfies SchemaRules
