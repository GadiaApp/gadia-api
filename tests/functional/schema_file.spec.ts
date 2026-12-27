import { readFile, rm } from 'node:fs/promises'
import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'

/**
 * Writes the classes of the test database in another file
 */
async function generate(outputPath: string) {
  const { config } = db.manager.get(db.primaryConnectionName)!
  const { schemaGeneration } = config
  config.schemaGeneration = { ...schemaGeneration, enabled: true, outputPath }
  try {
    const command = await ace.exec('schema:generate', ['--compact-output'])
    command.assertSucceeded()
    return await readFile(outputPath, 'utf8')
  } finally {
    config.schemaGeneration = schemaGeneration
    await rm(outputPath, { force: true })
  }
}

test.group('Schema file', () => {
  test('follows the migrations: run "bun run db:schema" after a change', async ({ assert }) => {
    const fresh = await generate(app.makePath(`tmp/schema_${process.pid}.ts`))
    const known = await readFile(app.makePath('database/schema.ts'), 'utf8')
    assert.equal(known, fresh)
  })
})
