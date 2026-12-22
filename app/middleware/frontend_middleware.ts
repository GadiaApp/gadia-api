import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import app from '@adonisjs/core/services/app'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isApi } from '#contracts/paths'

/**
 * Answers with the application on every address that is neither the API nor
 * a file: Angular then shows the right page. Runs before the audit log and
 * the rate limit, like the other files of the frontend.
 *
 * The page carries no ETag: the one of static files only compares size and
 * date, which can stay the same after an update.
 */
export default class FrontendMiddleware {
  async handle({ request, response }: HttpContext, next: NextFn) {
    const url = request.url()
    const isPage = !basename(url).includes('.') || url === '/index.html'
    if (!['GET', 'HEAD'].includes(request.method())) return next()
    if (!isPage || isApi(request)) return next()

    const page = await this.readPage()
    if (page === null) return next()

    response.header('Cache-Control', 'no-cache')
    response.type('html')
    return response.send(page)
  }

  /**
   * Returns null when the API runs without a frontend, as in development
   */
  private async readPage() {
    try {
      return await readFile(app.publicPath('index.html'), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
}
