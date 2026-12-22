/*
|--------------------------------------------------------------------------
| Scheduler
|--------------------------------------------------------------------------
|
| Called by the worker only. Preloading this file would make every ace
| command, "migration:run" included, look for the queue tables.
|
*/

import PurgeAuditLogsJob from '#jobs/purge_audit_logs_job'
import PurgeDeletedFilesJob from '#jobs/purge_deleted_files_job'

export async function registerSchedules() {
  /**
   * Time zone of the process, set with the TZ variable
   */
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()

  await PurgeAuditLogsJob.schedule({}).id('purge-audit-logs').cron('30 3 * * *').timezone(timeZone)
  await PurgeDeletedFilesJob.schedule({})
    .id('purge-deleted-files')
    .cron('45 3 * * *')
    .timezone(timeZone)
}
