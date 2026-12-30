import type { HttpContext } from '@adonisjs/core/http'
import Subject from '#models/subject'
import { byLabel } from '#services/names'
import { changeStructure, removeRow, updateRow } from '#services/structure_change'
import { createSubject } from '#services/subject_creation'
import { idValidator } from '#validators/id'
import { newSubjectValidator, subjectChangeValidator } from '#validators/structure'

export default class SubjectsController {
  async index() {
    const subjects = await Subject.all()
    return subjects
      .map(({ id, name, shortName, code, colour, isActive, isGeneric }) => ({
        id,
        name,
        shortName,
        code,
        colour,
        isActive,
        isGeneric,
      }))
      .sort(byLabel)
  }

  async create(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newSubjectValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await createSubject(values, trx)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(subjectChangeValidator)
    return updateRow(ctx, Subject, params.id, values)
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, Subject, params.id)
  }
}
