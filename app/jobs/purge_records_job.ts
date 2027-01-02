import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import { today } from '#services/calendar'
import { purgePictures } from '#services/paper_forms/form_pages'
import { purgePhotos } from '#services/photos/photo_purge'
import { purgeRecords } from '#services/pupil_record/record_purge'
import { purgeChoices } from '#services/year_plan/choices'

export default class PurgeRecordsJob extends BaseJob<Record<string, never>> {
  async handle() {
    logger.info(await purgeRecords(), 'Old measures and words erased')
    logger.info({ pictures: await purgePictures(today()) }, 'Pictures of the forms erased')
    logger.info({ photos: await purgePhotos() }, 'Photos of those who left erased')
    logger.info(await purgeChoices(), 'Choices of the former years erased')
  }
}
