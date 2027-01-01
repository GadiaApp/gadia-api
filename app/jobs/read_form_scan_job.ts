import BaseJob from '#services/base_job'
import { giveUpScan, readFormScan } from '#services/paper_forms/scans'

interface Payload {
  scanId: string
}

/**
 * How long a scan waits before it asks again whether the former one is read
 */
const WAIT = '5s'

/**
 * Whether this worker is reading a scan
 */
let isReading = false

/**
 * Reads the scan of some forms, one at a time: the worker only has the memory for one. The others go
 * back to the queue, where they hold back no other job. An attempt that stops leaves nothing: the next one reads the file from
 * its first page.
 */
export default class ReadFormScanJob extends BaseJob<Payload> {
  static options = { timeout: '20m' }

  async handle() {
    if (isReading) {
      await ReadFormScanJob.dispatch(this.payload).in(WAIT)
      return
    }
    isReading = true
    try {
      await readFormScan(this.payload.scanId)
    } finally {
      isReading = false
    }
  }

  async failed(error: Error) {
    await super.failed(error)
    await giveUpScan(this.payload.scanId)
  }
}
