import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { ExtraColumns } from '#contracts/exports'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import AbsenceExports from '#services/attendance/absence_exports'
import ListExports from '#services/list_exports'
import { explainSearch } from '#services/people_directory'
import { refuseOldProof } from '#services/recent_proof'
import {
  absenceExportValidator,
  peopleExportValidator,
  pupilExportValidator,
} from '#validators/exports'
import { idValidator } from '#validators/id'

/**
 * Lists to open in a spreadsheet. The log keeps how many lines left, never the
 * names. A column with addresses or national numbers needs a recent proof.
 */
export default class ExportsController {
  async people(ctx: HttpContext) {
    const { contacts, nationalNumber, ...filters } =
      await ctx.request.validateUsing(peopleExportValidator)
    const { rights } = ctx.signedIn
    const { target, grants } = await explainSearch(rights, filters.groupId)
    if (grants.length === 0) this.refuseGroup(ctx, target.id)
    const extras = { contacts, nationalNumber }
    await this.requireProof(ctx, extras)
    const list = await new ListExports(rights).people(filters, extras)
    ctx.accessed(target, [...grants, ...list.grants], list.rowCount)
    return list.file
  }

  async pupils(ctx: HttpContext) {
    const { params, ...extras } = await ctx.request.validateUsing(pupilExportValidator)
    const { rights } = ctx.signedIn
    const grant = await rights.explainGroup('pupil.identity', params.id, true)
    if (!grant) return this.refuseGroup(ctx, params.id)
    await this.requireProof(ctx, extras)
    const list = await new ListExports(rights).pupils(params.id, extras)
    ctx.accessed({ kind: 'group', id: params.id }, [grant, ...list.grants], list.rowCount)
    return list.file
  }

  async courses({ request, signedIn: { rights }, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const list = await new ListExports(rights).courses(params.id)
    accessed({ kind: 'list', id: null }, rights.of('class.manage'), list.rowCount)
    return list.file
  }

  async absences({ request, signedIn, accessed }: HttpContext) {
    const days = await request.validateUsing(absenceExportValidator)
    const list = await new AbsenceExports(signedIn.rights, days, db.connection()).absences()
    accessed({ kind: 'list', id: null }, list.grants, list.rowCount)
    return list.file
  }

  async halfDays({ request, signedIn, accessed }: HttpContext) {
    const days = await request.validateUsing(absenceExportValidator)
    const list = await new AbsenceExports(signedIn.rights, days, db.connection()).halfDays()
    accessed({ kind: 'list', id: null }, list.grants, list.rowCount)
    return list.file
  }

  private refuseGroup({ accessed }: HttpContext, id: string | null): never {
    accessed({ kind: 'group', id }, [])
    throw new GroupNotFound()
  }

  private async requireProof(ctx: HttpContext, extras: ExtraColumns) {
    if (Object.values(extras).some(Boolean)) await refuseOldProof(ctx)
  }
}
