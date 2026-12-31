import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { Grant } from '#contracts/rights'
import { OwnFamily } from '#exceptions/management_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import { kinOf } from '#services/pupil_record/access'
import { readFamilyRecord } from '#services/pupil_record/family_record'
import {
  readClassRecords,
  readOwnWritings,
  readPupilRecord,
} from '#services/pupil_record/record_reader'
import { sign } from '#services/pupil_record/signatures'
import { changeStructure } from '#services/structure_change'
import { idValidator } from '#validators/id'
import { signatureValidator } from '#validators/pupil_record'

const LIST = { kind: 'list', id: null } as const

/**
 * What was noted of the behaviour of the pupils, as each reader can see it
 */
export default class PupilRecordController {
  async mine({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await readOwnWritings(signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async classes({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await readClassRecords(signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async pupil({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const target = { kind: 'pupil', id: params.id } as const
    accessed(target, [])
    const client = db.connection()
    const grant = await signedIn.rights.explain('record.handle', params.id, client)
    if (!grant) throw new PupilNotFound()
    const kin = await kinOf(signedIn.rights, client)
    if (kin.has(params.id)) throw new OwnFamily(params.id)
    accessed(target, [grant])
    return readPupilRecord(params.id, client)
  }

  async family({ signedIn, accessed }: HttpContext) {
    const { content, grants } = await readFamilyRecord(signedIn.rights, db.connection())
    accessed(LIST, grants)
    return content
  }

  async sign(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(signatureValidator)
    let used: Grant[] = []
    await changeStructure(
      ctx,
      async (trx) => {
        const { id, grant } = await sign(values, ctx.signedIn.rights, trx)
        used = [grant]
        return { id }
      },
      undefined,
      { action: 'record.sign', kind: 'pupil', grants: () => used }
    )
    return null
  }
}
