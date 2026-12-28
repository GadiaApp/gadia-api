import type { HttpContext } from '@adonisjs/core/http'
import { LETTER_VARIABLES } from '#contracts/letters'
import LetterTemplate from '#models/letter_template'
import SchoolSettings from '#models/school_settings'
import { lockSchoolSettings } from '#services/school_identity'
import { changeStructure, lockRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import {
  letterheadValidator,
  letterTemplateValidator,
  newLetterTemplateValidator,
} from '#validators/letters'

const LOGGED = { action: 'attendance.settings', kind: 'setting' } as const

/**
 * Texts of the letters, in the words of the school
 */
export default class LetterTemplatesController {
  async index({ showsNobody }: HttpContext) {
    showsNobody()
    const rows = await LetterTemplate.query().orderBy('name')
    const settings = await SchoolSettings.first()
    return {
      letterhead: settings?.letterhead ?? null,
      templates: rows.map(({ id, kind, name, subject, body }) => ({
        ...{ id, kind, name, subject, body },
      })),
      variables: LETTER_VARIABLES,
    }
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newLetterTemplateValidator)
    return changeStructure(
      ctx,
      async (trx) => {
        const { id } = await LetterTemplate.create(values, { client: trx })
        return { id }
      },
      undefined,
      LOGGED
    )
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(letterTemplateValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        const row = await lockRow(LetterTemplate, params.id, trx)
        await row.merge(values).save()
        return { id: row.id }
      },
      undefined,
      { ...LOGGED, id: params.id }
    )
    return null
  }

  /**
   * The letters already made keep their own text
   */
  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        const row = await lockRow(LetterTemplate, params.id, trx)
        await row.delete()
        return { id: row.id }
      },
      undefined,
      { ...LOGGED, id: params.id }
    )
    return null
  }

  async changeLetterhead(ctx: HttpContext) {
    const { letterhead } = await ctx.request.validateUsing(letterheadValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        const settings = await lockSchoolSettings(trx)
        await settings.merge({ letterhead }).save()
        return { id: null }
      },
      undefined,
      LOGGED
    )
    return null
  }
}
