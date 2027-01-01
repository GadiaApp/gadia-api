import type { Job } from '@adonisjs/queue'
import db from '@adonisjs/lucid/services/db'
import ApplyImportJob from '#jobs/apply_import_job'
import CheckImportJob from '#jobs/check_import_job'
import CheckSignInJob from '#jobs/check_sign_in_job'
import FollowCalculationJob from '#jobs/follow_calculation_job'
import ReadFormScanJob from '#jobs/read_form_scan_job'
import SendEmailCheckJob from '#jobs/send_email_check_job'
import SendFamilyNoticeJob from '#jobs/send_family_notice_job'
import SendNoticeJob from '#jobs/send_notice_job'
import SendPasswordResetJob from '#jobs/send_password_reset_job'
import SendRecordNoticeJob from '#jobs/send_record_notice_job'

const JOBS: Record<string, new () => Job> = {
  ReadFormScanJob,
  ApplyImportJob,
  CheckImportJob,
  CheckSignInJob,
  FollowCalculationJob,
  SendEmailCheckJob,
  SendFamilyNoticeJob,
  SendNoticeJob,
  SendPasswordResetJob,
  SendRecordNoticeJob,
}

export async function listJobs() {
  const rows = await db.from('queue_jobs').orderBy('id')
  return rows.map(({ data, execute_at: startsAt }) => ({
    text: data as string,
    startsAt: Number(startsAt),
    ...JSON.parse(data),
  }))
}

/**
 * Does the waiting work once, with the work that it creates, even planned later, in this process: a worker would not see the mail
 * server nor the clock of the test. Returns the errors.
 */
export async function runJobs(): Promise<Error[]> {
  const jobs = await listJobs()
  await db.from('queue_jobs').delete()
  const errors: Error[] = []
  for (const { id, name, payload } of jobs) {
    const job = new JOBS[name]()
    job.$hydrate(payload, { jobId: id, name, attempt: 1 } as any)
    try {
      await job.execute()
    } catch (error) {
      errors.push(error as Error)
    }
  }
  if (jobs.length > 0) errors.push(...(await runJobs()))
  return errors
}
