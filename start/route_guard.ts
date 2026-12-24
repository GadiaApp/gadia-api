/**
 * Runs when the server starts, once every route is known.
 */
import router from '@adonisjs/core/services/router'
import { assertRoutesHaveRules } from '#services/route_rules'

router.commit()
assertRoutesHaveRules(Object.values(router.toJSON()).flat())
