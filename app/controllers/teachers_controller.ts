import type { HttpContext } from '@adonisjs/core/http'
import { searchTeachers } from '#services/teacher_choice'
import { teacherSearchValidator } from '#validators/classes'

export default class TeachersController {
  async index({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { search } = await request.validateUsing(teacherSearchValidator)
    const { teachers, grants } = await searchTeachers(rights, search)
    accessed({ kind: 'list', id: null }, grants)
    return teachers
  }
}
