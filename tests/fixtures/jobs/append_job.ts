import { appendFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { Job } from '@adonisjs/queue'

/**
 * Writes one line when it starts and one when it ends. Test only.
 */
export default class AppendJob extends Job<{ file: string; name: string; ms: number }> {
  async execute() {
    const { file, name, ms } = this.payload
    await appendFile(file, `start ${name} ${process.pid}\n`)
    await delay(ms)
    await appendFile(file, `end ${name}\n`)
  }
}
