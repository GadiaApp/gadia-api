import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { inTransaction } from '#services/queue_service'
import AppendJob from '#tests/fixtures/jobs/append_job'
import FailingJob from '#tests/fixtures/jobs/failing_job'
import { createTrace, startWorker, waitFor } from '#tests/helpers/worker'

const PAYLOAD = { file: '/dev/null', name: 'unused', ms: 0 }

async function countJobs() {
  const [row] = await db.from('queue_jobs').count('* as total')
  return Number(row.total)
}

test.group('Queue', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('forgets a job when its transaction is rolled back', async ({ assert }) => {
    const trx = await db.transaction()
    await AppendJob.dispatch(PAYLOAD).with(inTransaction(trx))
    await trx.rollback()

    assert.equal(await countJobs(), 0)
  })

  test('shows a job once its transaction is committed', async ({ assert }) => {
    const trx = await db.transaction()
    await AppendJob.dispatch(PAYLOAD).with(inTransaction(trx))
    assert.equal(await countJobs(), 0)

    await trx.commit()
    assert.equal(await countJobs(), 1)
  })

  test('runs each job once with two workers', async ({ assert, cleanup }) => {
    const { file, lines } = await createTrace(cleanup)
    const workers = [startWorker(cleanup), startWorker(cleanup)]
    await waitFor(async () => workers.every((worker) => worker.output().includes('Starting')))

    const names = Array.from({ length: 20 }, (_, i) => `job-${i}`)
    await AppendJob.dispatchMany(names.map((name) => ({ file, name, ms: 200 })))
    await waitFor(async () => (await countJobs()) === 0)

    const started = await lines('start')
    const runs = started.map((line) => line.split(' '))
    assert.sameMembers(
      runs.map(([, name]) => name),
      names
    )
    assert.lengthOf([...new Set(runs.map(([, , pid]) => pid))], 2)
  }).timeout(20_000)

  test('resumes the job of a killed worker', async ({ assert, cleanup }) => {
    const { file, count } = await createTrace(cleanup)
    await AppendJob.dispatch({ file, name: 'crash', ms: 1000 })

    const victim = startWorker(cleanup)
    await waitFor(async () => (await count('start')) === 1)
    await victim.stop('SIGKILL')
    assert.equal(await count('end'), 0)

    startWorker(cleanup)
    await waitFor(async () => (await count('end')) === 1)
    assert.equal(await count('start'), 2)
  }).timeout(20_000)

  test('logs a job that fails', async ({ cleanup }) => {
    await FailingJob.dispatch({})
    const worker = startWorker(cleanup)
    await waitFor(async () => /FailingJob.*failed/i.test(worker.output()))
  }).timeout(20_000)

  test('finishes the current job before stopping', async ({ assert, cleanup }) => {
    const { file, count } = await createTrace(cleanup)
    await AppendJob.dispatch({ file, name: 'last', ms: 600 })

    const worker = startWorker(cleanup)
    await waitFor(async () => (await count('start')) === 1)
    assert.equal(await worker.stop('SIGTERM'), 0)
    assert.equal(await count('end'), 1)
  }).timeout(20_000)
})
