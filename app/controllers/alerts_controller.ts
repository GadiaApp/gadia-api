import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import AlertModels from '#services/alerts/alert_models'
import { endAlert, readAlerts, startAlert } from '#services/alerts/alert_service'
import { changeDisplays } from '#services/displays/logged_change'
import {
  alertModelChangeValidator,
  alertStartValidator,
  newAlertModelValidator,
} from '#validators/alerts'
import { idValidator } from '#validators/id'

const MANAGED = { action: 'alert.manage', kind: 'alert' } as const

export default class AlertsController {
  async index({ showsNobody }: HttpContext) {
    showsNobody()
    return db.transaction((trx) => readAlerts(trx))
  }

  async settings({ showsNobody }: HttpContext) {
    showsNobody()
    return db.transaction((trx) => readAlerts(trx))
  }

  async start(ctx: HttpContext) {
    const { modelId, replaces } = await ctx.request.validateUsing(alertStartValidator)
    return changeDisplays(ctx, { action: 'alert.start', kind: 'alert' }, async (trx) => {
      const wanted = { modelId, replaces: replaces ?? null }
      const { alert, former } = await startAlert(wanted, ctx.signedIn.account.personId, trx)
      const { id, name } = alert
      if (!former) return { id, event: 'alert_started', detail: name, result: { id } }
      return { id, event: 'alert_replaced', detail: `${former.name} → ${name}`, result: { id } }
    })
  }

  async end(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return changeDisplays(ctx, { action: 'alert.end', kind: 'alert' }, async (trx) => {
      const { id, name } = await endAlert(params.id, ctx.signedIn.account.personId, trx)
      return { id, event: 'alert_ended', detail: name, result: null }
    })
  }

  async createModel(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newAlertModelValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const { model, detail } = await new AlertModels(trx).create(values)
      return { id: model.id, event: 'alert_model_changed', detail, result: { id: model.id } }
    })
  }

  async updateModel(ctx: HttpContext) {
    const { params, version, ...values } =
      await ctx.request.validateUsing(alertModelChangeValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const { model, detail } = await new AlertModels(trx).change(params.id, version, values)
      return { id: model.id, event: 'alert_model_changed', detail, result: null }
    })
  }

  async removeModel(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return changeDisplays(ctx, MANAGED, async (trx) => {
      const { model, detail } = await new AlertModels(trx).remove(params.id)
      return { id: model.id, event: 'alert_model_changed', detail, result: null }
    })
  }
}
