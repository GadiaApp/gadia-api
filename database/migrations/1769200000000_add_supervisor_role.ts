import { BaseSchema } from '@adonisjs/lucid/schema'

const allow = (roles: string[]) => {
  const names = roles.map((role) => `'${role}'`).join(', ')
  return `
    alter table staff_roles
      drop constraint staff_roles_role_check,
      add constraint staff_roles_role_check check (role in (${names}))
  `
}

/**
 * Separates the supervisors from the school life. Going back is refused once
 * somebody had this role, even in the past: it would be forgotten.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(allow(['supervisor', 'school_life', 'management', 'admin']))
  }

  async down() {
    this.schema.raw(allow(['school_life', 'management', 'admin']))
  }
}
