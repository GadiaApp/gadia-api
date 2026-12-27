import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { SiteRequired } from '#exceptions/structure_exceptions'
import Room from '#models/room'
import Site from '#models/site'
import { byLabel } from '#services/names'
import { changeStructure, lockRow, removeRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { newRoomsValidator, roomChangeValidator } from '#validators/structure'

const FIRST_SITE = 'Site principal'

/**
 * Finds the only site of the school, or creates the first one. Two people who
 * start at the same time wait for each other.
 */
async function findOnlySite(client: TransactionClientContract) {
  await client.rawQuery('lock table sites in share row exclusive mode')
  const sites = await Site.query({ client }).limit(2)
  if (sites.length > 1) throw new SiteRequired()
  const { id } = sites[0] ?? (await Site.create({ name: FIRST_SITE }, { client }))
  return id
}

export default class RoomsController {
  async index() {
    const rooms = await Room.query().preload('types')
    return rooms
      .map(({ id, siteId, name, capacity, isActive, isOpenToPupils, types }) => ({
        id,
        siteId,
        name,
        capacity,
        isActive,
        isOpenToPupils,
        typeIds: types.sort(byLabel).map((type) => type.id),
      }))
      .sort(byLabel)
  }

  async create(ctx: HttpContext) {
    const { names, typeIds = [], ...values } = await ctx.request.validateUsing(newRoomsValidator)
    const { rooms } = await changeStructure(ctx, async (trx) => {
      const siteId = values.siteId ?? (await findOnlySite(trx))
      const created: { id: string; name: string }[] = []
      for (const name of names) {
        const room = await Room.create({ ...values, siteId, name }, { client: trx })
        await room.related('types').attach(typeIds, trx)
        created.push({ id: room.id, name })
      }
      return { id: null, rooms: created }
    })
    return rooms
  }

  async update(ctx: HttpContext) {
    const { params, typeIds, ...values } = await ctx.request.validateUsing(roomChangeValidator)
    await changeStructure(ctx, async (trx) => {
      const room = await lockRow(Room, params.id, trx)
      await room.merge(values).save()
      if (typeIds) await room.related('types').sync(typeIds, true, trx)
      return { id: room.id }
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, Room, params.id)
  }
}
