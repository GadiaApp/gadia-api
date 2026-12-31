import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Action } from '#contracts/rights'
import Group from '#models/group'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { namePupils } from '#services/attendance/pupils'
import { activeOn, schoolTime } from '#services/calendar'
import { matchShownNames } from '#services/name_search'
import { byName } from '#services/names'
import type { Rights } from '#services/rights_service'

const MOST_FOUND = 20

const WRITING: Action = 'record.write'

/**
 * Finds by their names the pupils whom somebody can write about
 */
export async function searchPupils(name: string, rights: Rights, client: QueryClientContract) {
  const found = await Person.query({ client })
    .where(rights.pupils(WRITING))
    .where((query) => matchShownNames(query, name))
    .orderBy('lastName')
    .orderBy('firstName')
    .limit(MOST_FOUND + 1)
  const ids = found.slice(0, MOST_FOUND).map(({ id }) => id)
  const people = await namePupils(ids, schoolTime().day, client)
  return {
    grants: await usedFor(ids, rights, client),
    content: { pupils: [...people.values()].sort(byName), hasMore: found.length > MOST_FOUND },
  }
}

/**
 * The classes and groups of the present year whose pupils somebody can write to
 */
export async function listOwnGroups(rights: Rights, client: QueryClientContract) {
  const { day } = schoolTime()
  const groups = await Group.query({ client })
    .where(rights.groups(WRITING))
    .whereIn('schoolYearId', activeOn(SchoolYear.query({ client }).select('id'), day))
    .orderBy('kind')
    .orderBy('name')
  return groups.map(({ id, name, kind }) => ({ id, name, kind }))
}

/**
 * Pupils of a class or group today, among those whom somebody can write about
 */
export async function listPupilsOf(groupId: string, rights: Rights, client: QueryClientContract) {
  const { day } = schoolTime()
  const rows = await client
    .from('enrolments')
    .where('group_id', groupId)
    .where('starts_on', '<=', day)
    .where((query) => query.whereNull('ends_on').orWhere('ends_on', '>=', day))
    .where(rights.pupils(WRITING, 'enrolments.pupil_id') as any)
    .distinct('pupil_id')
  const ids = rows.map(({ pupil_id: id }) => id as string)
  const people = await namePupils(ids, day, client)
  return {
    grants: await usedFor(ids, rights, client),
    content: { pupils: [...people.values()].sort(byName) },
  }
}

async function usedFor(ids: string[], rights: Rights, client: QueryClientContract) {
  const used = await rights.explainAll(WRITING, ids, client)
  return [...new Set([...rights.of(WRITING).slice(0, 1), ...used])]
}
