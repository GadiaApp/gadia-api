import type { HttpContext } from '@adonisjs/core/http'
import Level from '#models/level'

export default class LevelsController {
  async index({ signedIn, accessed }: HttpContext) {
    accessed({ kind: 'list', id: null }, signedIn.rights.of('staff.manage'))
    const levels = await Level.query().orderBy('position').orderBy('name')
    return levels.map(({ id, name }) => ({ id, name }))
  }
}
