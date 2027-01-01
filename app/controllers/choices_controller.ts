import type { HttpContext } from '@adonisjs/core/http'
import { changePeople } from '#services/managed_change'
import { readChoices, writeChoices } from '#services/year_plan/choices'
import { changeOptions } from '#services/year_plan/options'
import { writePupilTrainings } from '#services/year_plan/planned_trainings'
import { idValidator } from '#validators/id'
import { pupilTrainingsValidator } from '#validators/trainings'
import { choicesValidator, optionsValidator } from '#validators/year_plan'

/**
 * Subjects, options and languages that the pupils take for a year
 */
export default class ChoicesController {
  async index({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, rights.of('pupil.enrol'))
    return readChoices(params.id, rights)
  }

  async update(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(choicesValidator)
    await changePeople(ctx, (trx) =>
      writeChoices(params.id, input, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }

  async updateOptions(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(optionsValidator)
    await changePeople(ctx, (trx) =>
      changeOptions(params.id, input, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }

  async updateTrainings(ctx: HttpContext) {
    const { params, ...input } = await ctx.request.validateUsing(pupilTrainingsValidator)
    await changePeople(ctx, (trx) =>
      writePupilTrainings(params.id, input, ctx.signedIn.rights, trx, (target, grants) =>
        ctx.changed(trx, target, grants)
      )
    )
    return null
  }
}
