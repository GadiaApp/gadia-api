import app from '@adonisjs/core/services/app'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import type { ErrorResponse } from '#exceptions/base_exception'

export default class HttpExceptionHandler extends ExceptionHandler {
  protected debug = !app.inProduction

  /**
   * Builds the response body. Outside debug mode, an internal error never
   * exposes its message or code: they can contain SQL or file paths.
   */
  toBody(error: any, requestId: string, debug: boolean): ErrorResponse {
    const status = error.status || 500
    const hidden = status >= 500 && !debug

    return {
      success: false,
      requestId,
      error: {
        status,
        code: (!hidden && error.code) || 'INTERNAL_SERVER_ERROR',
        message: (!hidden && error.message) || 'An unexpected error occurred',
        ...(debug && error.details ? { details: error.details } : {}),
      },
    }
  }

  async handle(error: any, ctx: HttpContext) {
    const body = this.toBody(error, ctx.request.id() as string, this.debug)

    /**
     * Rate limit errors carry the Retry-After header
     */
    const headers: Record<string, any> = error.headers ?? error.getDefaultHeaders?.() ?? {}
    for (const [name, value] of Object.entries(headers)) ctx.response.header(name, value)

    return ctx.response.status(body.error.status).send(body)
  }

  /**
   * The framework reports each error once, after this level is chosen.
   */
  protected getErrorLogLevel(error: any) {
    return error.status >= 500 ? 'error' : 'debug'
  }
}
