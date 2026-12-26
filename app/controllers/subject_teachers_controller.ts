import type { HttpContext } from '@adonisjs/core/http'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import { changeStructure } from '#services/structure_change'
import {
  chooseSubjectTeachers,
  listSubjectTeachers,
  listTeachersOfSubjects,
} from '#services/subject_teachers'
import { subjectTeachersValidator } from '#validators/classes'
import { idValidator } from '#validators/id'

export default class SubjectTeachersController {
  async index({ signedIn: { rights }, accessed }: HttpContext) {
    const { teachers, grants } = await listTeachersOfSubjects(rights)
    accessed({ kind: 'list', id: null }, grants)
    return teachers
  }

  async show({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const { teachers, grants } = await listSubjectTeachers(params.id, rights)
    accessed({ kind: 'list', id: null }, grants)
    return teachers
  }

  async update(ctx: HttpContext) {
    const { params, teacherIds } = await ctx.request.validateUsing(subjectTeachersValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await chooseSubjectTeachers(params.id, teacherIds, ctx.signedIn.rights, trx)
        return { id: params.id }
      },
      ReferenceNotFound,
      { action: 'class.manage', kind: 'structure', id: params.id }
    )
    return null
  }
}
