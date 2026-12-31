import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { NetworkNotFound } from '#exceptions/transit_exceptions'
import { readAuthor } from '#services/managed_change'
import { catalogue } from '#services/transit/catalogue'
import TransitSettings, { listNetworks, searchStations } from '#services/transit/transit_settings'
import { idValidator } from '#validators/id'
import {
  catalogueValidator,
  networkValidator,
  stationChoiceValidator,
  stationSearchValidator,
} from '#validators/transit'

const SETTING = { kind: 'setting', id: null } as const

/**
 * Transit networks and stations that the displays of the school can show
 */
export default class TransitController {
  async show({ showsNobody }: HttpContext) {
    showsNobody()
    return { networks: await listNetworks() }
  }

  async search({ request, showsNobody }: HttpContext) {
    const { search } = await request.validateUsing(catalogueValidator)
    showsNobody()
    const entries = await catalogue.search(search)
    return {
      networks: entries.map(({ resourceId, name, detail, updatesUrl }) => ({
        ...{ resourceId, name, detail },
        hasLiveTimes: updatesUrl !== null,
      })),
    }
  }

  async stations({ request, showsNobody }: HttpContext) {
    const { params, search } = await request.validateUsing(stationSearchValidator)
    showsNobody()
    return { stations: await searchStations(params.id, search) }
  }

  async add(ctx: HttpContext) {
    const { resourceId } = await ctx.request.validateUsing(networkValidator)
    const entry = await catalogue.find(resourceId)
    if (!entry) throw new NetworkNotFound()
    return { id: await this.change(ctx, (settings) => settings.add(entry)) }
  }

  async choose(ctx: HttpContext) {
    const { params, stationIds } = await ctx.request.validateUsing(stationChoiceValidator)
    await this.change(ctx, (settings) => settings.choose(params.id, stationIds))
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(ctx, (settings) => settings.remove(params.id))
    return null
  }

  private change<Result>(ctx: HttpContext, act: (settings: TransitSettings) => Promise<Result>) {
    return db.transaction(async (trx) => {
      await ctx.changed(trx, SETTING, ctx.signedIn.rights.of('school.update'))
      return act(new TransitSettings(readAuthor(ctx), trx))
    })
  }
}
