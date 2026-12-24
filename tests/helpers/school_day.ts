import { DateTime, Settings } from 'luxon'
import type { Group } from '@japa/runner/core'

/**
 * Runs the tests of a group in the school year that they create, whatever the
 * day they are started on. The time still goes by.
 */
export function onSchoolDay(group: Group, day = '2026-10-01') {
  group.each.setup(() => {
    const offset = DateTime.fromISO(`${day}T10:00:00Z`).toMillis() - Date.now()
    const original = Settings.now
    Settings.now = () => Date.now() + offset
    return () => {
      Settings.now = original
    }
  })
}
