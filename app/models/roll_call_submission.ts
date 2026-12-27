import type { SendingOutcome } from '#contracts/attendance'
import { RollCallSubmissionSchema } from '#database/schema'

/**
 * What a device has sent, with its own hour and what was answered
 */
export default class RollCallSubmission extends RollCallSubmissionSchema {
  declare outcome: SendingOutcome
}
