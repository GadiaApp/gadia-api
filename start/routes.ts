/*
 |--------------------------------------------------------------------------
 | Routes file
 |--------------------------------------------------------------------------
 |
 | Every route lives under /api: the frontend is served from the same address.
 |
 */

import env from '#start/env'
import { HEALTH_PATHS } from '#contracts/health'
import router from '@adonisjs/core/services/router'

const HealthController = () => import('#controllers/health_controller')

router.get(HEALTH_PATHS.live, [HealthController, 'live'])
router.get(HEALTH_PATHS.ready, [HealthController, 'ready'])

router
  .group(() => {
    router.get('/', () => ({ name: 'gadia', version: env.get('APP_VERSION', 'dev') }))
  })
  .prefix('/api')
