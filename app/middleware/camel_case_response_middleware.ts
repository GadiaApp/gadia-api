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
    const value = typeof input?.toJSON === 'function' ? input.toJSON() : input

    if (Array.isArray(value)) return value.map((item) => this.convertKeysToCamelCase(item))
    if (value === null || typeof value !== 'object') return value

    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        this.toCamelCase(key),
        this.convertKeysToCamelCase(item),
      ])
    )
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
