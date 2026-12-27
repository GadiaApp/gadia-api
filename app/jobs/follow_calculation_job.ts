import BaseJob from '#services/base_job'
import CalculationFollower from '#services/solver/calculation_follower'

interface Payload {
  calculationId: string
  turn: number
}

/**
 * Asks for news of a calculation, then ends: another job asks again some seconds
 * later. A calculation can last an hour, and would block a worker.
 */
export default class FollowCalculationJob extends BaseJob<Payload> {
  async handle() {
    await new CalculationFollower().run(this.payload.calculationId, this.payload.turn)
  }

  async failed(error: Error) {
    await super.failed(error)
    await new CalculationFollower().giveUp(this.payload.calculationId)
  }
}
