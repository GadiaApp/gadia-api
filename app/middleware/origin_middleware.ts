import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { WrongOrigin } from '#exceptions/sign_in_exceptions'
import env from '#start/env'

const READS = ['GET', 'HEAD', 'OPTIONS']

/**
 * Refuses the changes sent by the page of another site, with the cookies of a
 * person who is signed in here. Browsers always announce the origin of a
 * change, and other tools do not hold the cookies of anybody.
 */
export default class OriginMiddleware {
  async handle({ request }: HttpContext, next: NextFn) {
    const origin = request.header('origin')
    const isForeign = origin !== undefined && origin !== new URL(env.get('APP_URL')).origin
    if (isForeign && !READS.includes(request.method())) throw new WrongOrigin()
    return next()
  }
}
