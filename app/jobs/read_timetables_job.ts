import ReadTimetableJob from '#jobs/read_timetable_job'
import TransitNetwork from '#models/transit_network'
import BaseJob from '#services/base_job'

/**
 * Every night. Each network has its own job: one that fails does not hold the others.
 */
export default class ReadTimetablesJob extends BaseJob<Record<string, never>> {
  async handle() {
    for (const { id } of await TransitNetwork.query().select('id')) {
      await ReadTimetableJob.dispatch({ networkId: id })
    }
  }
}
