import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Action, Grant } from '#contracts/rights'
import Notebook from '#services/pupil_record/notebook'
import { listEntries } from '#services/pupil_record/record_reader'
import { changeStructure } from '#services/structure_change'
import {
  entryChangeValidator,
  newEntriesValidator,
  showValidator,
  versionValidator,
} from '#validators/pupil_record'

/**
 * Words from the school to the families
 */
export default class NotebookController {
  async index({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await listEntries(signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  async write(ctx: HttpContext) {
    const { pupilIds, publication, ...said } = await ctx.request.validateUsing(newEntriesValidator)
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx) => {
        const { grants } = await new Notebook(ctx.signedIn.rights, trx).write(
          pupilIds,
          said,
          publication
        )
        used = grants
        for (const id of pupilIds.slice(1)) await ctx.changed(trx, { kind: 'pupil', id }, grants)
        return { id: pupilIds[0] }
      },
      undefined,
      { action: 'record.write', kind: 'pupil', id: pupilIds[0], grants: () => used }
    )
    return null
  }

  async update(ctx: HttpContext) {
    const { params, version, ...said } = await ctx.request.validateUsing(entryChangeValidator)
    return this.change(ctx, 'record.write', (one) => one.change(params.id, version, said))
  }

  async remove(ctx: HttpContext) {
    const { params, version } = await ctx.request.validateUsing(versionValidator)
    return this.change(ctx, 'record.write', (one) => one.remove(params.id, version))
  }

  async publish(ctx: HttpContext) {
    const { params, version, publication } = await ctx.request.validateUsing(showValidator)
    return this.change(ctx, 'record.handle', (one) => one.publish(params.id, version, publication))
  }

  private async change(
    ctx: HttpContext,
    action: Action,
    write: (notebook: Notebook) => Promise<{ pupilId: string; grants: Grant[] }>
  ) {
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx) => {
        const done = await write(new Notebook(ctx.signedIn.rights, trx))
        used = done.grants
        return { id: done.pupilId }
      },
      undefined,
      { action, kind: 'pupil', grants: () => used }
    )
    return null
  }
}
