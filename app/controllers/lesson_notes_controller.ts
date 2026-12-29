import type { HttpContext } from '@adonisjs/core/http'
import type { Grant } from '#contracts/rights'
import { readNote, writeNote } from '#services/day_changes/lesson_notes'
import { changeStructure } from '#services/structure_change'
import { lessonNoteValidator } from '#validators/days'
import { idValidator } from '#validators/id'

/**
 * The word that the pupils read on a lesson
 */
export default class LessonNotesController {
  async show({ request, signedIn, showsNobody }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    showsNobody()
    return readNote(params.id, signedIn.rights)
  }

  async update(ctx: HttpContext) {
    const { params, version, note } = await ctx.request.validateUsing(lessonNoteValidator)
    const { id } = params
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx) => {
        used = await writeNote({ id, version, note }, ctx.signedIn.rights, trx)
        return { id }
      },
      undefined,
      { action: 'lesson.note', kind: 'lesson', id, grants: () => used }
    )
    return null
  }
}
