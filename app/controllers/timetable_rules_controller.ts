import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { HttpContext } from '@adonisjs/core/http'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import { listRuleTargets } from '#services/rule_targets'
import { changeStructure } from '#services/structure_change'
import TimetableRules, { readRules } from '#services/timetable_rules'
import { idValidator } from '#validators/id'
import {
  hoursRuleValidator,
  limitsValidator,
  placeRulesValidator,
  recessRuleValidator,
  rulesCopyValidator,
  subjectRulesValidator,
} from '#validators/timetable_rules'

/**
 * What the timetables of a year have to respect
 */
export default class TimetableRulesController {
  async show({ request, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    const rules = await readRules(params.id)
    return { ...rules, ...(await listRuleTargets(params.id)) }
  }

  async updateHours(ctx: HttpContext) {
    const { params, version, kind, targetIds, hours } =
      await ctx.request.validateUsing(hoursRuleValidator)
    return this.change(ctx, params.id, version, (rules) =>
      rules.replaceHours(kind, targetIds, hours)
    )
  }

  async updateLimits(ctx: HttpContext) {
    const { params, version, audience, targetIds, limits } =
      await ctx.request.validateUsing(limitsValidator)
    return this.change(ctx, params.id, version, (rules) =>
      rules.replaceLimits(audience, targetIds, limits)
    )
  }

  async updateRecess(ctx: HttpContext) {
    const { params, version, protectsRecess, exemptsLongLessons } =
      await ctx.request.validateUsing(recessRuleValidator)
    return this.change(ctx, params.id, version, (rules) =>
      rules.protectRecess(protectsRecess, exemptsLongLessons)
    )
  }

  async updateSubjects(ctx: HttpContext) {
    const { params, version, limits, gaps } = await ctx.request.validateUsing(subjectRulesValidator)
    return this.change(ctx, params.id, version, (rules) => rules.replaceSubjects(limits, gaps))
  }

  async updatePlaces(ctx: HttpContext) {
    const { params, version, lunch, travels } = await ctx.request.validateUsing(placeRulesValidator)
    return this.change(
      ctx,
      params.id,
      version,
      (rules) => rules.replacePlaces(lunch, travels),
      TimetableRules.lockEveryYear
    )
  }

  async copy(ctx: HttpContext) {
    const { params, version, fromId } = await ctx.request.validateUsing(rulesCopyValidator)
    let result = { copied: 0, teachersLeft: 0 }
    const saved = await this.change(ctx, params.id, version, async (rules) => {
      result = await rules.copyFrom(fromId)
    })
    return { ...saved, ...result }
  }

  private async change(
    ctx: HttpContext,
    id: string,
    version: number,
    write: (rules: TimetableRules) => Promise<void>,
    prepare?: (trx: TransactionClientContract) => Promise<void>
  ) {
    await changeStructure(
      ctx,
      async (trx) => {
        await prepare?.(trx)
        await write(await TimetableRules.open(id, version, trx))
        return { id }
      },
      ReferenceNotFound,
      { action: 'timetable.build', kind: 'structure', id }
    )
    return { version: version + 1 }
  }
}
