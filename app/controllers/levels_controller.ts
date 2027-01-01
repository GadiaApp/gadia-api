import type { HttpContext } from '@adonisjs/core/http'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Level from '#models/level'
import { changeStructure, removeRow, updateRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { levelChangeValidator, levelOrderValidator, newLevelValidator } from '#validators/structure'

export default class LevelsController {
  async index() {
    const levels = await Level.query().orderBy('position').orderBy('name')
    return levels.map(({ id, name, shortName }) => ({ id, name, shortName }))
  }

  /**
   * A new level comes last.
   */
  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newLevelValidator)
    return changeStructure(ctx, async (trx) => {
      const last = await Level.query({ client: trx }).orderBy('position', 'desc').first()
      const position = (last?.position ?? 0) + 1
      const { id } = await Level.create({ ...values, position }, { client: trx })
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(levelChangeValidator)
    return updateRow(ctx, Level, params.id, values)
  }

  /**
   * Takes every level in its new order. A list that misses one was read before
   * somebody else added it.
   */
  async sort(ctx: HttpContext) {
    const { ids } = await ctx.request.validateUsing(levelOrderValidator)
    await changeStructure(ctx, async (trx) => {
      const levels = await Level.query({ client: trx }).orderBy('id').forUpdate()
      const isComplete = levels.length === ids.length && levels.every(({ id }) => ids.includes(id))
      if (!isComplete) throw new ChangedMeanwhile()
      for (const level of levels) await level.merge({ position: ids.indexOf(level.id) + 1 }).save()
      return { id: null }
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, Level, params.id)
  }
}
