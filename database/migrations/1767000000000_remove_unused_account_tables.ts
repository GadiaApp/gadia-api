import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * No version of Gadia ever wrote to these tables: accounts use new ones.
 * Ordered so that a table goes before those it refers to.
 */
const TABLES = [
  'login_histories',
  'sso_identities',
  'sso_providers',
  'api_tokens',
  'refresh_tokens',
  'devices',
  'role_permissions',
  'permissions',
  'users',
  'roles',
]

export default class extends BaseSchema {
  async up() {
    const user = await this.db.from('users').first()
    if (user) {
      throw new Error(
        'The table users is not empty, although Gadia never used it. Nothing was changed. Remove its rows, or move them elsewhere, then migrate again.'
      )
    }

    this.schema.alterTable('audit_logs', (table) => table.dropForeign('user_id'))
    for (const table of TABLES) this.schema.dropTable(table)
  }

  async down() {
    throw new Error('This migration cannot be undone: restore the backup made before the update.')
  }
}
