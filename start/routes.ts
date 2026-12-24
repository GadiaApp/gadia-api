/**
 * Every route lives under /api: the frontend is served from the same address.
 * Each one says who can use it, or the server refuses to start. Run "bun run
 * api:types" after a change: it updates the types used by the frontend.
 */
import { HEALTH_PATHS } from '#contracts/health'
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'

const InfoController = () => import('#controllers/info_controller')
const SignInController = () => import('#controllers/sign_in_controller')
const ActivationController = () => import('#controllers/activation_controller')
const MyAccountController = () => import('#controllers/my_account_controller')
const HealthController = () => import('#controllers/health_controller')
const GroupsController = () => import('#controllers/groups_controller')
const PeopleController = () => import('#controllers/people_controller')
const AccountsController = () => import('#controllers/accounts_controller')
const GuardiansController = () => import('#controllers/guardians_controller')
const StaffController = () => import('#controllers/staff_controller')
const PupilsController = () => import('#controllers/pupils_controller')

router
  .group(() => {
    router.get(HEALTH_PATHS.live, [HealthController, 'live'])
    router.get(HEALTH_PATHS.ready, [HealthController, 'ready'])
    router.get('/api', [InfoController, 'show'])
    router.post('/api/auth/login', [SignInController, 'signIn'])
    router.post('/api/auth/logout', [SignInController, 'signOut'])
    router.post('/api/auth/activation/check', [ActivationController, 'check'])
    router.post('/api/auth/activation', [ActivationController, 'activate'])
  })
  .use(middleware.access('public'))

router
  .group(() => {
    router.get('/api/auth/session', [SignInController, 'show'])
    router.post('/api/account/password', [MyAccountController, 'changePassword'])
    router.get('/api/account/sessions', [MyAccountController, 'listSessions'])
    router.delete('/api/account/sessions/:id', [MyAccountController, 'closeSession'])
    router.delete('/api/account/sessions', [MyAccountController, 'closeOtherSessions'])
  })
  .use(middleware.access('signed_in'))

router
  .group(() => {
    router.get('/api/groups', [GroupsController, 'index'])
    router.get('/api/groups/:id/pupils', [GroupsController, 'pupils'])
    router.get('/api/pupils/:id', [PupilsController, 'show'])
  })
  .use(middleware.access('pupil.identity'))

router
  .group(() => {
    router.get('/api/people', [PeopleController, 'index'])
    router.get('/api/people/:id', [PeopleController, 'show'])
    router.post('/api/accounts/codes', [AccountsController, 'issueCodes'])
    router.post('/api/people/:id/account/disable', [AccountsController, 'disable'])
    router.post('/api/people/:id/account/enable', [AccountsController, 'enable'])
  })
  .use(middleware.access('family_account.manage'))

router
  .group(() => {
    router.patch('/api/people/:id', [PeopleController, 'update'])
    router.post('/api/pupils/:id/guardians', [GuardiansController, 'add'])
    router.put('/api/pupils/:id/guardians/:guardianId', [GuardiansController, 'changeAccess'])
  })
  .use(middleware.access('person.update'))

router
  .group(() => {
    router.get('/api/staff', [StaffController, 'index'])
    router.post('/api/staff', [StaffController, 'give'])
    router.post('/api/staff/:id/end', [StaffController, 'end'])
    router.patch('/api/staff/people/:id', [PeopleController, 'updateStaff'])
  })
  .use(middleware.access('staff.manage'))

router
  .group(() => {
    router.get('/api/staff/alerts', [StaffController, 'alerts'])
  })
  .use(middleware.access('log.read'))
