import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import SignInPurgeService from '#services/sign_in_purge_service'

@inject()
export default class PurgeSignInDataJob extends BaseJob<Record<string, never>> {
  constructor(private purge: SignInPurgeService) {
    super()
  }

  async handle() {
    logger.info(await this.purge.run(), 'Old sign-in data purged')
  }
}
