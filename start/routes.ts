/*
 |--------------------------------------------------------------------------
 | Routes file
 |--------------------------------------------------------------------------
 |
 | Every route lives under /api: the frontend is served from the same address.
 |
 */

import env from '#start/env'
import router from '@adonisjs/core/services/router'

router
  .group(() => {
    router.get('/', () => ({ name: 'gadia', version: env.get('APP_VERSION', 'dev') }))
  })
  .prefix('/api')
