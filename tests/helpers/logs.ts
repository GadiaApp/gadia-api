import type { TestContext } from '@japa/runner/core'
import db from '@adonisjs/lucid/services/db'
import DataAccess from '#models/data_access'
import SecurityEvent from '#models/security_event'

/**
 * Makes PostgreSQL refuse every new line of a log until the end of the test
 */
export async function breakLog(table: string, cleanup: TestContext['cleanup']) {
  await db.rawQuery(`alter table ${table} add constraint broken check (false) not valid`)
  cleanup(async () => {
    await db.rawQuery(`alter table ${table} drop constraint broken`)
  })
}

export async function listEvents() {
  const events = await SecurityEvent.query().orderBy('createdAt')
  return events.map(({ kind, personId, actorId }) => ({ kind, personId, actorId }))
}

export async function listKinds() {
  const events = await listEvents()
  return events.map(({ kind }) => kind)
}

export async function listAccesses() {
  const rows = await DataAccess.query().orderBy('createdAt').orderBy('action')
  return rows.map(({ personId, lentBy, action, targetKind, targetId, isRefused }) => ({
    personId,
    lentBy,
    action,
    targetKind,
    targetId,
    isRefused,
  }))
}
