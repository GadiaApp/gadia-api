import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { InUse, ReferenceNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import { listCourses, readCourse } from '#services/course_directory'
import { setLevelHours } from '#services/course_hours'
import CourseManager from '#services/course_manager'
import { readAuthor } from '#services/managed_change'
import { refuseOldProof } from '#services/recent_proof'
import { changeStructure } from '#services/structure_change'
import { courseChangeValidator, levelHoursValidator, newCourseValidator } from '#validators/classes'
import { idValidator } from '#validators/id'

export default class CoursesController {
  async index({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'list', id: null }, signedIn.rights.of('class.manage'))
    return listCourses(Course.query().where({ schoolYearId: params.id }))
  }

  async show({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    accessed({ kind: 'course', id: params.id }, signedIn.rights.of('class.manage'))
    return readCourse(params.id)
  }

  async create(ctx: HttpContext) {
    const {
      params,
      weeklyMinutes = null,
      ...input
    } = await ctx.request.validateUsing(newCourseValidator)
    return this.change(ctx, async (courses) => {
      const { id } = await courses.create(params.id, { ...input, weeklyMinutes })
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const {
      params,
      version,
      weeklyMinutes = null,
      ...input
    } = await ctx.request.validateUsing(courseChangeValidator)
    await this.change(
      ctx,
      async (courses) => {
        await courses.change(params.id, version, { ...input, weeklyMinutes })
        return { id: params.id }
      },
      params
    )
    return null
  }

  /**
   * Sets the duration of subjects in whole levels
   */
  async setHours(ctx: HttpContext) {
    const { params, hours } = await ctx.request.validateUsing(levelHoursValidator)
    const { changed } = await changeStructure(
      ctx,
      async (trx) => ({
        id: null,
        changed: await setLevelHours(params.id, hours, readAuthor(ctx).actorId, trx),
      }),
      ReferenceNotFound,
      { action: 'class.manage', kind: 'course' }
    )
    return { changed }
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await this.change(
      ctx,
      async (courses) => {
        await courses.remove(params.id)
        return { id: params.id }
      },
      { ...params, MissingLink: InUse }
    )
    return null
  }

  private change(
    ctx: HttpContext,
    apply: (courses: CourseManager) => Promise<{ id: string }>,
    { id, MissingLink = ReferenceNotFound }: { id?: string; MissingLink?: new () => Error } = {}
  ) {
    const write = (trx: TransactionClientContract) =>
      apply(
        new CourseManager(ctx.signedIn.rights, readAuthor(ctx), trx, () => refuseOldProof(ctx, trx))
      )
    return changeStructure(ctx, write, MissingLink, { action: 'class.manage', kind: 'course', id })
  }
}
