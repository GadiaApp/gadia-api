import type { HttpContext } from '@adonisjs/core/http'
import LogReader from '#services/log_reader'
import { accessLogValidator, securityLogValidator } from '#validators/logs'

/**
 * Reading a log leaves a line too: everybody who can read it sees who did.
 */
export default class LogsController {
  async security({ request, signedIn, accessed }: HttpContext) {
    const filters = await request.validateUsing(securityLogValidator)
    accessed({ kind: 'log', id: filters.personId ?? null }, signedIn.rights.of('log.read'))
    return new LogReader().security(filters)
  }

  async accesses({ request, signedIn, accessed }: HttpContext) {
    const filters = await request.validateUsing(accessLogValidator)
    accessed({ kind: 'log', id: filters.personId ?? null }, signedIn.rights.of('log.read'))
    return new LogReader().accesses(filters, signedIn.rights)
  }
}
