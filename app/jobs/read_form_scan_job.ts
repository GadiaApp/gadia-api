import BaseJob from '#services/base_job'
import { giveUpScan, readFormScan } from '#services/paper_forms/scans'

interface Payload {
  scanId: string
}

/**
 * Reads the scan of some forms. An attempt that stops leaves nothing: the next one reads the file from
 * its first page.
 */
export default class ReadFormScanJob extends BaseJob<Payload> {
  static options = { timeout: '20m' }

  async handle() {
    await readFormScan(this.payload.scanId)
  }

  async failed(error: Error) {
    await super.failed(error)
    await giveUpScan(this.payload.scanId)
  }
}
