import { DateTime } from 'luxon'
import Person from '#models/person'
import SecurityEvent from '#models/security_event'
import StaffRole from '#models/staff_role'
import { byLabel, byName, describeName } from '#services/names'

const ALERT_DAYS = 30

/**
 * Lists the roles that are not over, those of the future included.
 */
export async function listStaff(day: string) {
  const roles = await StaffRole.query()
    .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
    .preload('person', (person) => person.preload('account'))
    .preload('levels')
    .orderBy('startsOn')
  return roles
    .map(({ id, role, startsOn, endsOn, levels, person }) => ({
      id,
      role,
      startsOn,
      endsOn,
      levels: levels.map((level) => ({ id: level.id, name: level.name })).sort(byLabel),
      person: { ...describeName(person), status: person.account?.status ?? null },
    }))
    .sort((a, b) => byName(a.person, b.person))
}

/**
 * Lists the roles given lately, whoever has them: an administrator can take any
 * role, or give one to an invented person. The management reads it: they may do
 * so, but not in secret. A role given by a command of the server has no actor.
 */
export async function listAlerts() {
  const events = await SecurityEvent.query()
    .where('kind', 'role_given')
    .where('createdAt', '>', DateTime.now().minus({ days: ALERT_DAYS }).toJSDate())
    .orderBy('createdAt', 'desc')
  const ids = events.flatMap(({ personId, actorId }) => [personId!, ...(actorId ? [actorId] : [])])
  const people = await Person.findMany([...new Set(ids)])
  const names = new Map(people.map((person) => [person.id, describeName(person)]))
  return events.map(({ id, detail, createdAt, personId, actorId }) => ({
    id,
    role: detail,
    createdAt: createdAt.toUTC().toISO()!,
    person: names.get(personId!) ?? null,
    actor: (actorId && names.get(actorId)) || null,
    byServer: actorId === null,
  }))
}
