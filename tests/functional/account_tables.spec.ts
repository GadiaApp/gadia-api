import { copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import dbConfig from '#config/database'
import { MigrationRunner } from '@adonisjs/lucid/migration'

const MIGRATION = '1767000000000_remove_unused_account_tables.ts'
const REMOVED = [
  'api_tokens',
  'devices',
  'login_histories',
  'permissions',
  'refresh_tokens',
  'role_permissions',
  'roles',
  'sso_identities',
  'sso_providers',
  'users',
]

async function tables(connection?: string) {
  const { rows } = await db
    .connection(connection)
    .rawQuery("select tablename from pg_tables where schemaname = 'public'")
  return rows.map((row: { tablename: string }) => row.tablename) as string[]
}

/**
 * Creates a database in the state it had just before the migration, and
 * returns a function that applies the migration to it
 */
async function createOldDatabase(cleanup: (callback: () => Promise<void>) => void) {
  const name = 'gadia_account_tables'
  const folder = `tmp/${name}`
  const source = app.makePath('database/migrations')
  const target = app.makePath(folder)

  await db.rawQuery(`drop database if exists ${name}`)
  await db.rawQuery(`create database ${name}`)
  const { connection } = dbConfig.connections.postgres
  db.manager.add(name, {
    client: 'pg',
    connection: { ...(connection as object), database: name },
    migrations: { naturalSort: true, paths: [folder] },
  })
  cleanup(async () => {
    await db.manager.close(name, true)
    await db.rawQuery(`drop database ${name}`)
    await rm(target, { recursive: true })
  })

  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  const files = await readdir(source)
  for (const file of files.filter((entry) => entry < MIGRATION)) {
    await copyFile(join(source, file), join(target, file))
  }

  const migrate = async () => {
    const runner = new MigrationRunner(db, app, { direction: 'up', connectionName: name })
    await runner.run()
    return runner.error
  }
  const error = await migrate()
  if (error) throw error

  return {
    name,
    async applyMigration() {
      await copyFile(join(source, MIGRATION), join(target, MIGRATION))
      return migrate()
    },
  }
}

test.group('Unused account tables', () => {
  test('are gone, unlike the audit log and the files', async ({ assert }) => {
    const names = await tables()
    assert.deepEqual(
      names.filter((name) => REMOVED.includes(name)),
      []
    )
    assert.includeMembers(names, ['audit_logs', 'stored_files'])
  })

  test('are removed from an older database, which keeps its audit log', async ({
    assert,
    cleanup,
  }) => {
    const old = await createOldDatabase(cleanup)
    await db.connection(old.name).table('audit_logs').insert({ action: 'before' })
    assert.includeMembers(await tables(old.name), REMOVED)

    assert.isNull(await old.applyMigration())
    const names = await tables(old.name)
    assert.isEmpty(names.filter((name) => REMOVED.includes(name)))
    assert.lengthOf(await db.connection(old.name).from('audit_logs'), 1)
  })

  test('stay when an account exists', async ({ assert, cleanup }) => {
    const old = await createOldDatabase(cleanup)
    await db.connection(old.name).table('users').insert({ email: 'a@example.test' })

    const error = await old.applyMigration()
    assert.match(String(error?.message), /users is not empty/)
    assert.includeMembers(await tables(old.name), REMOVED)
    assert.lengthOf(await db.connection(old.name).from('users'), 1)
  })
})
