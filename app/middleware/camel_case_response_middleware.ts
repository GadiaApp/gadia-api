import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

export default class CamelCaseResponseMiddleware {
  static toCamelCase(key: string): string {
    return key.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
  }

  static convertKeysToCamelCase(input: any): any {
    if (Buffer.isBuffer(input) || input instanceof Uint8Array) return input

    /**
     * Dates and models know how to become plain values
     */
    if (typeof input?.toJSON === 'function') return this.convertKeysToCamelCase(input.toJSON())

    if (Array.isArray(input)) {
      return input.map((item) => this.convertKeysToCamelCase(item))
    } else if (input !== null && typeof input === 'object') {
      return Object.fromEntries(
        Object.entries(input).map(([key, value]) => [
          this.toCamelCase(key),
          this.convertKeysToCamelCase(value),
        ])
      )
    }
    return input
  }

  async handle(ctx: HttpContext, next: NextFn) {
    await next()

    const res = ctx.response
    if (res.hasStream || res.hasFileToStream) return

    const body = res.getBody()

    const camelCased = CamelCaseResponseMiddleware.convertKeysToCamelCase(body)
    res.send(camelCased)
  }
}
