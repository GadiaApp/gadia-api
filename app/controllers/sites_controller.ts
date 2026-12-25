import type { HttpContext } from '@adonisjs/core/http'
import Site from '#models/site'
import { byLabel } from '#services/names'
import { changeStructure, removeRow, updateRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { newSiteValidator, siteChangeValidator } from '#validators/structure'

export default class SitesController {
  async index() {
    const sites = await Site.all()
    return sites.map(({ id, name, address }) => ({ id, name, address })).sort(byLabel)
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newSiteValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await Site.create(values, { client: trx })
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(siteChangeValidator)
    return updateRow(ctx, Site, params.id, values)
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, Site, params.id)
  }
}
