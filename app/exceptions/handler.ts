import { STATUS_CODES } from 'node:http'
import { errors as vineErrors } from '@vinejs/vine'
import app from '@adonisjs/core/services/app'
import { Exception } from '@adonisjs/core/exceptions'
import { ExceptionHandler, type HttpContext } from '@adonisjs/core/http'
import { OutsideFailure } from '#exceptions/outside_failure'
import type { DayClash } from '#services/day_changes/snapshot'
import type { Proof } from '#contracts/mfa'
import type { BasicResponse } from '#middleware/response_formatter_middleware'

export interface FieldError {
  /**
   * Path of the field, such as "contacts.0.email"
   */
  field: string
  rule: string
  message: string
}

export interface ErrorResponse extends BasicResponse {
  success: false
  error: {
    status: number
    code: string
    message: string
    fields?: FieldError[]

    /**
     * What to send to prove who you are, before trying again
     */
    needs?: Proof

    /**
     * Who stops a change that is about several people
     */
    personId?: string

    /**
     * How many rows stop the change
     */
    count?: number

    /**
     * How many attempts are left before a wait
     */
    remaining?: number

    /**
     * When a printed code stopped working
     */
    expiredAt?: string

    /**
     * What is already taken at the time of a lesson
     */
    clashes?: DayClash[]
  }
}

export default class HttpExceptionHandler extends ExceptionHandler {
  protected debug = !app.inProduction

  /**
   * An error can come from anywhere, with any status: only a real error status
   * is used, never one that would look like a success.
   */
  private statusOf(error: any): number {
    const status = error?.status
    return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500
  }

  /**
   * Describes the error to the client. Only the errors of the application and
   * of AdonisJS choose their message, and above 500 only those that name another
   * service. The others can contain SQL or file
   * paths: they are only shown in debug mode.
   */
  private describe(error: any, status: number, debug: boolean): ErrorResponse['error'] {
    if (error instanceof vineErrors.E_VALIDATION_ERROR) {
      return {
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid',
        fields: error.messages.map(({ field, rule, message }: FieldError) => ({
          field,
          rule,
          message,
        })),
      }
    }

    if (status >= 500 && !(error instanceof OutsideFailure)) {
      return {
        status,
        code: (debug && error?.code) || 'INTERNAL_SERVER_ERROR',
        message: (debug && error?.message) || 'An unexpected error occurred',
      }
    }

    const name = STATUS_CODES[status] ?? 'Error'
    const own = error instanceof Exception ? error : undefined
    return {
      status,
      code: own?.code || name.toUpperCase().replace(/[^A-Z]+/g, '_'),
      message: own?.message || name,
      ...(own && 'fields' in own ? { fields: own.fields as FieldError[] } : {}),
      ...(own && 'needs' in own ? { needs: own.needs as Proof } : {}),
      ...(own && 'personId' in own ? { personId: own.personId as string } : {}),
      ...(own && 'count' in own ? { count: own.count as number } : {}),
      ...(own && 'remaining' in own ? { remaining: own.remaining as number } : {}),
      ...(own && 'expiredAt' in own ? { expiredAt: own.expiredAt as string } : {}),
      ...(own && 'clashes' in own ? { clashes: own.clashes as DayClash[] } : {}),
    }
  }

  toBody(error: any, requestId: string, debug: boolean): ErrorResponse {
    return {
      success: false,
      requestId,
      error: this.describe(error, this.statusOf(error), debug),
    }
  }

  /**
   * Sends the headers that an error carries, such as Retry-After for a rate
   * limit.
   */
  async handle(error: any, ctx: HttpContext) {
    const body = this.toBody(error, ctx.request.id() as string, this.debug)

    if (error instanceof Exception && body.error.status < 500) {
      const { headers, getDefaultHeaders } = error as any
      const values = headers ?? getDefaultHeaders?.call(error) ?? {}
      for (const [name, value] of Object.entries(values)) ctx.response.header(name, value as string)
    }

    return ctx.response.status(body.error.status).send(body)
  }

  /**
   * The framework reports each error once, after this level is chosen.
   */
  protected getErrorLogLevel(error: any) {
    return this.statusOf(error) >= 500 ? 'error' : 'debug'
  }
}
