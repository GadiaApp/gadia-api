import BaseJob from '#services/base_job'
import { reportUnfinished } from '#services/unfinished_sign_ins'

interface Payload {
  sessionId: string
}

export default class CheckSignInJob extends BaseJob<Payload> {
  async handle() {
    await reportUnfinished(this.payload.sessionId)
  }
}
