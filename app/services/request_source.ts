import type { HttpContext } from '@adonisjs/core/http'
import type { Source } from '#contracts/logs'

export function readSource({ request }: HttpContext): Source {
  return { address: request.ip(), userAgent: request.header('user-agent') ?? null }
}
