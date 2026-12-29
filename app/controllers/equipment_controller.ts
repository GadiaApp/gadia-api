import type { HttpContext } from '@adonisjs/core/http'
import Equipment from '#models/equipment'
import { byLabel } from '#services/names'
import { changeStructure, removeRow, updateRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { equipmentChangeValidator, newNameValidator } from '#validators/structure'

/**
 * What the school lends from a room to another, such as a trolley of laptops
 */
export default class EquipmentController {
  async index() {
    const equipment = await Equipment.all()
    return equipment.map(({ id, name, isActive }) => ({ id, name, isActive })).sort(byLabel)
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newNameValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await Equipment.create(values, { client: trx })
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(equipmentChangeValidator)
    return updateRow(ctx, Equipment, params.id, values)
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, Equipment, params.id)
  }
}
