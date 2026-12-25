import type { Job } from '@adonisjs/queue'
import db from '@adonisjs/lucid/services/db'
import SendEmailCheckJob from '#jobs/send_email_check_job'
import SendPasswordResetJob from '#jobs/send_password_reset_job'

const JOBS: Record<string, new () => Job> = { SendEmailCheckJob, SendPasswordResetJob }

export async function listJobs() {
  const rows = await db.from('queue_jobs').orderBy('id')
  return rows.map(({ data }) => ({ text: data as string, ...JSON.parse(data) }))
}

/**
 * Does the waiting work once, in this process: a worker would not see the mail
 * server nor the clock of the test. Returns the errors.
 */
export async function runJobs() {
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
  return errors
}
