import type { HttpContext } from '@adonisjs/core/http'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import PupilFile from '#services/pupil_file'
import { idValidator } from '#validators/id'

export default class PupilsController {
  async show({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const { file, grants } = await new PupilFile(signedIn.rights).read(params.id)
    accessed({ kind: 'pupil', id: params.id }, grants)
    if (!file) throw new PupilNotFound()
    return file
  }
}
