import env from '#start/env'
import PurgeAuditLogsJob from '#jobs/purge_audit_logs_job'
import PurgeDeletedFilesJob from '#jobs/purge_deleted_files_job'
import PurgeSignInDataJob from '#jobs/purge_sign_in_data_job'

/**
 * Called by the worker only. Preloading this file would make every ace command,
 * "migration:run" included, look for the queue tables.
 */
export async function registerSchedules() {
  const timeZone = env.get('TZ')

  await PurgeAuditLogsJob.schedule({}).id('purge-audit-logs').cron('30 3 * * *').timezone(timeZone)
  await PurgeDeletedFilesJob.schedule({})
    .id('purge-deleted-files')
    .cron('45 3 * * *')
    .timezone(timeZone)
  await PurgeSignInDataJob.schedule({})
    .id('purge-sign-in-data')
    .cron('0 4 * * *')
    .timezone(timeZone)
}
