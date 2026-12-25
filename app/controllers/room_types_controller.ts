import type { HttpContext } from '@adonisjs/core/http'
import RoomType from '#models/room_type'
import { byLabel } from '#services/names'
import { changeStructure, removeRow, updateRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { nameChangeValidator, newNameValidator } from '#validators/structure'

export default class RoomTypesController {
  async index() {
    const types = await RoomType.all()
    return types.map(({ id, name }) => ({ id, name })).sort(byLabel)
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newNameValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await RoomType.create(values, { client: trx })
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, name } = await ctx.request.validateUsing(nameChangeValidator)
    return updateRow(ctx, RoomType, params.id, { name })
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, RoomType, params.id)
  }
}
