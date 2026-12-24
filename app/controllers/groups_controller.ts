import type { HttpContext } from '@adonisjs/core/http'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import Group from '#models/group'
import type Level from '#models/level'
import Person from '#models/person'
import { activeOn } from '#services/calendar'
import { byLabel, byName, describeName } from '#services/names'
import { idValidator } from '#validators/id'

const nameOf = (level: Level | null) => level?.name ?? null

export default class GroupsController {
  async index({ signedIn, accessed }: HttpContext) {
    accessed({ kind: 'list', id: null }, signedIn.rights.of('pupil.identity'))
    const groups = await Group.query()
      .where(signedIn.rights.groups('pupil.identity'))
      .preload('level')
    return groups
      .map(({ id, kind, name, level }) => ({ id, kind, name, level: nameOf(level) }))
      .sort((a, b) => a.kind.localeCompare(b.kind) || byLabel(a, b))
  }

  async pupils({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const { rights } = signedIn
    const grant = await rights.explainGroup('pupil.identity', params.id)
    const target = { kind: 'group' as const, id: params.id }
    if (!grant) {
      accessed(target, [])
      throw new GroupNotFound()
    }

    const pupils = await Person.query()
      .where(rights.pupils('pupil.identity'))
      .whereHas('enrolments', (link) => activeOn(link.where('groupId', params.id), rights.day))
    const pupilIds = pupils.map(({ id }) => id)
    accessed(target, [grant, ...(await rights.explainAll('pupil.identity', pupilIds))])
    return pupils.map(describeName).sort(byName)
  }
}
