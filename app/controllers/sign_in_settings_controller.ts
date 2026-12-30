import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { readAuthor } from '#services/managed_change'
import IdentityProviders, {
  checkProvider,
  listProviders,
} from '#services/sign_in_methods/identity_providers'
import {
  chooseSpaces,
  describeSpaces,
  listSignInChanges,
  previewSpaces,
  readMethods,
} from '#services/sign_in_methods/space_settings'
import {
  newProviderValidator,
  providerCheckValidator,
  providerValidator,
  spacesValidator,
} from '#validators/sign_in_settings'

const TARGET = { kind: 'setting', id: null } as const
const grantsOf = ({ signedIn }: HttpContext) => signedIn.rights.of('sign_in.adjust')

/**
 * How people come in: with a Gadia account, or from an identity provider
 */
export default class SignInSettingsController {
  /**
   * For the sign-in page, before anybody is known
   */
  async methods() {
    return readMethods()
  }

  async show(ctx: HttpContext) {
    ctx.accessed(TARGET, grantsOf(ctx))
    const { day } = ctx.signedIn.rights
    return { providers: await listProviders(), spaces: await describeSpaces(day) }
  }

  async preview(ctx: HttpContext) {
    const { spaces } = await ctx.request.validateUsing(spacesValidator)
    ctx.accessed(TARGET, grantsOf(ctx))
    return previewSpaces(spaces, ctx.signedIn.rights.day)
  }

  async choose(ctx: HttpContext) {
    const { spaces } = await ctx.request.validateUsing(spacesValidator)
    const { day } = ctx.signedIn.rights
    await this.apply(ctx, (trx) => chooseSpaces(spaces, readAuthor(ctx), day, trx))
    return null
  }

  async add(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(newProviderValidator)
    const id = await this.apply(ctx, (trx) => this.providers(ctx, trx).create(values))
    return { id }
  }

  async change(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(providerValidator)
    await this.apply(ctx, (trx) => this.providers(ctx, trx).update(params.id, values))
    return null
  }

  async check(ctx: HttpContext) {
    const keys = await ctx.request.validateUsing(providerCheckValidator)
    ctx.accessed(TARGET, grantsOf(ctx))
    return { outcome: await checkProvider(keys) }
  }

  async changes({ signedIn, accessed }: HttpContext) {
    accessed({ kind: 'alerts', id: null }, signedIn.rights.of('log.read'))
    return listSignInChanges()
  }

  private providers(ctx: HttpContext, trx: TransactionClientContract) {
    return new IdentityProviders(readAuthor(ctx), ctx.signedIn.rights.day, trx)
  }

  private async apply<Result>(
    ctx: HttpContext,
    change: (trx: TransactionClientContract) => Promise<Result>
  ): Promise<Result> {
    return db.transaction(async (trx) => {
      await ctx.changed(trx, TARGET, grantsOf(ctx))
      return change(trx)
    })
  }
}
