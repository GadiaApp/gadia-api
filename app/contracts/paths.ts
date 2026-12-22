import type { HttpRequest } from '@adonisjs/core/http'

export function isApi(request: HttpRequest) {
  return /^\/api(\/|$)/.test(request.url())
}
