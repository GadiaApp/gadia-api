import logger from '@adonisjs/core/services/logger'
import ReadTimetableJob from '#jobs/read_timetable_job'
import TransitNetwork from '#models/transit_network'
import BaseJob from '#services/base_job'
import { catalogue } from '#services/transit/catalogue'

/**
 * Every night. A network can have moved its files, or started a live feed: its addresses are read
 * again first. Each network then has its own job: one that fails does not hold the others.
 */
export default class ReadTimetablesJob extends BaseJob<Record<string, never>> {
  async handle() {
    for (const network of await TransitNetwork.all()) {
      await this.refresh(network)
      await ReadTimetableJob.dispatch({ networkId: network.id })
    }
  }

  private async refresh(network: TransitNetwork) {
    try {
      const entry = await catalogue.find(network.resourceId)
      if (!entry) return
      const { timetableUrl, updatesUrl, alertsUrl } = entry
      await network.merge({ timetableUrl, updatesUrl, alertsUrl }).save()
    } catch (error) {
      logger.warn({ err: error }, 'The addresses of a transit network stay as they were')
    }
  }
}
