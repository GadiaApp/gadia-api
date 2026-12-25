import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import { InUse, ReferenceNotFound } from '#exceptions/structure_exceptions'
import Group from '#models/group'
import type Level from '#models/level'
import Person from '#models/person'
import { activeOn } from '#services/calendar'
import GroupDirectory from '#services/group_directory'
import GroupManager from '#services/group_manager'
import { byLabel, byName, describeName } from '#services/names'
import { changeStructure } from '#services/structure_change'
import { groupChangeValidator, headTeachersValidator, newGroupValidator } from '#validators/classes'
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

  async overview({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('pupil.identity'))
    return new GroupDirectory(rights).list(params.id)
  }

  async show({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const grant = await rights.explainGroup('pupil.identity', params.id, true)
    const target = { kind: 'group' as const, id: params.id }
    if (!grant) {
      accessed(target, [])
      throw new GroupNotFound()
    }
    const sheet = await new GroupDirectory(rights).read(params.id)
    const ids = sheet.pupils.map(({ id }) => id)
    accessed(target, [grant, ...(await rights.explainAll('pupil.identity', ids))])
    return sheet
  }

  async create(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(newGroupValidator)
    return this.change(ctx, async (groups) => {
      const { id } = await groups.create(params.id, values)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(groupChangeValidator)
    await this.change(
      ctx,
      async (groups) => {
        await groups.update(params.id, values)
        return { id: params.id }
      },
      params
    )
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(
      ctx,
      async (groups) => {
        await groups.remove(params.id)
        return { id: params.id }
      },
      { ...params, MissingLink: InUse }
    )
    return null
  }

  async chooseHeadTeachers(ctx: HttpContext) {
    const { params, teacherIds } = await ctx.request.validateUsing(headTeachersValidator)
    await this.change(
      ctx,
      async (groups) => {
        await groups.chooseHeadTeachers(params.id, teacherIds)
        return { id: params.id }
      },
      params
    )
    return null
  }

  private change(
    ctx: HttpContext,
    apply: (groups: GroupManager) => Promise<{ id: string }>,
    { id, MissingLink = ReferenceNotFound }: { id?: string; MissingLink?: new () => Error } = {}
  ) {
    const write = (trx: TransactionClientContract) =>
      apply(new GroupManager(ctx.signedIn.rights, trx))
    return changeStructure(ctx, write, MissingLink, { action: 'class.manage', kind: 'group', id })
  }
}
