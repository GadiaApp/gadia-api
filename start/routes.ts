/*
 |--------------------------------------------------------------------------
 | Routes file
 |--------------------------------------------------------------------------
 |
 | Every route lives under /api: the frontend is served from the same address.
 | Run "bun run api:types" after a change: it updates the types used by the
 | frontend.
 |
 */

import { HEALTH_PATHS } from '#contracts/health'
import router from '@adonisjs/core/services/router'

const InfoController = () => import('#controllers/info_controller')
const HealthController = () => import('#controllers/health_controller')

router.get(HEALTH_PATHS.live, [HealthController, 'live'])
router.get(HEALTH_PATHS.ready, [HealthController, 'ready'])
router.get('/api', [InfoController, 'show'])
