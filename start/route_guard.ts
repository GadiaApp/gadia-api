/**
 * Runs when the server starts. The files of this folder load at the same time:
 * the import of the routes makes sure that they are all known here.
 */
import '#start/routes'
import router from '@adonisjs/core/services/router'
import { assertGraveRoutesExist, assertRoutesHaveRules } from '#services/route_rules'

router.commit()
const routes = Object.values(router.toJSON()).flat()
assertRoutesHaveRules(routes)
assertGraveRoutesExist(routes)
