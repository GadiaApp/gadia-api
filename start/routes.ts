/**
 * Every route lives under /api: the frontend is served from the same address.
 * Run "bun run api:types" after a change: it updates the types used by the
 * frontend.
 */
import { HEALTH_PATHS } from '#contracts/health'
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'

const InfoController = () => import('#controllers/info_controller')
const SignInController = () => import('#controllers/sign_in_controller')
const ActivationController = () => import('#controllers/activation_controller')
const MyAccountController = () => import('#controllers/my_account_controller')
const HealthController = () => import('#controllers/health_controller')

router.get(HEALTH_PATHS.live, [HealthController, 'live'])
router.get(HEALTH_PATHS.ready, [HealthController, 'ready'])
router.get('/api', [InfoController, 'show'])

router.post('/api/auth/login', [SignInController, 'signIn'])
router.post('/api/auth/logout', [SignInController, 'signOut'])
router.post('/api/auth/activation/check', [ActivationController, 'check'])
router.post('/api/auth/activation', [ActivationController, 'activate'])

router
  .group(() => {
    router.get('/api/auth/session', [SignInController, 'show'])
    router.post('/api/account/password', [MyAccountController, 'changePassword'])
    router.get('/api/account/sessions', [MyAccountController, 'listSessions'])
    router.delete('/api/account/sessions/:id', [MyAccountController, 'closeSession'])
    router.delete('/api/account/sessions', [MyAccountController, 'closeOtherSessions'])
  })
  .use(middleware.signedIn())
