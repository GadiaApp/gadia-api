import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ImageTooLarge } from '#exceptions/school_exceptions'
import Mailer from '#services/mailer'
import { readAuthor } from '#services/managed_change'
import SchoolIdentity from '#services/school_identity'
import { readUpload } from '#services/upload'
import { schoolValidator } from '#validators/school'

const MAX_LOGO_BYTES = 1024 * 1024
const TARGET = { kind: 'setting', id: null } as const

export default class SchoolController {
  async show() {
    const { name, logoId, contact } = await new SchoolIdentity().read()
    const { isReady: canSendMail } = new Mailer()
    return { name, logo: logoId && `/api/school/logo/${logoId}`, canSendMail, contact }
  }

  /**
   * The address changes with the image, so browsers can keep it. The image can
   * do nothing by itself, even opened alone.
   */
  async showLogo({ params, response }: HttpContext) {
    const { type, content } = await new SchoolIdentity().openLogo(String(params.id))
    response.header('Content-Type', type)
    response.header('Cache-Control', 'public, max-age=31536000, immutable')
    response.header('Content-Security-Policy', "default-src 'none'; sandbox")
    response.stream(content)
  }

  async update(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(schoolValidator)
    await this.change(ctx, (school, trx) => school.describe(values, readAuthor(ctx), trx))
    return null
  }

  async replaceLogo(ctx: HttpContext) {
    const { content } = await readUpload(ctx, 'logo', MAX_LOGO_BYTES, ImageTooLarge)
    await this.change(ctx, (school, trx) => school.changeLogo(content, readAuthor(ctx), trx))
    return null
  }

  async removeLogo(ctx: HttpContext) {
    await this.change(ctx, (school, trx) => school.changeLogo(null, readAuthor(ctx), trx))
    return null
  }

  private async change(
    ctx: HttpContext,
    apply: (school: SchoolIdentity, trx: TransactionClientContract) => Promise<void>
  ) {
    await db.transaction(async (trx) => {
      await ctx.changed(trx, TARGET, ctx.signedIn.rights.of('school.update'))
      await apply(new SchoolIdentity(), trx)
    })
  }
}
