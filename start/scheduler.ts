import env from '#start/env'
import PurgeAttendanceJob from '#jobs/purge_attendance_job'
import PurgeCalculationsJob from '#jobs/purge_calculations_job'
import PurgeDeletedFilesJob from '#jobs/purge_deleted_files_job'
import PurgeDisplaysJob from '#jobs/purge_displays_job'
import PurgeImportsJob from '#jobs/purge_imports_job'
import PurgeLogsJob from '#jobs/purge_logs_job'
import PurgeRecordsJob from '#jobs/purge_records_job'
import PurgeSignInDataJob from '#jobs/purge_sign_in_data_job'
import ReadTimetablesJob from '#jobs/read_timetables_job'
import WarnOfRecordsJob from '#jobs/warn_of_records_job'

/**
 * Called by the worker only. Preloading this file would make every ace command,
 * "migration:run" included, look for the queue tables.
 */
export async function registerSchedules() {
  const timeZone = env.get('TZ')

  await PurgeLogsJob.schedule({}).id('purge-logs').cron('30 3 * * *').timezone(timeZone)
  await PurgeDeletedFilesJob.schedule({})
    .id('purge-deleted-files')
    .cron('45 3 * * *')
    .timezone(timeZone)
  await PurgeSignInDataJob.schedule({})
    .id('purge-sign-in-data')
    .cron('0 4 * * *')
    .timezone(timeZone)
  await PurgeImportsJob.schedule({}).id('purge-imports').cron('15 4 * * *').timezone(timeZone)
  await PurgeCalculationsJob.schedule({})
    .id('purge-calculations')
    .cron('25 4 * * *')
    .timezone(timeZone)
  await PurgeAttendanceJob.schedule({}).id('purge-attendance').cron('35 4 * * *').timezone(timeZone)
  await PurgeRecordsJob.schedule({}).id('purge-records').cron('40 4 * * *').timezone(timeZone)
  await WarnOfRecordsJob.schedule({}).id('warn-of-records').cron('*/10 * * * *').timezone(timeZone)
  await ReadTimetablesJob.schedule({}).id('read-timetables').cron('50 4 * * *').timezone(timeZone)
  await PurgeDisplaysJob.schedule({}).id('purge-displays').cron('20 4 * * *').timezone(timeZone)
}
