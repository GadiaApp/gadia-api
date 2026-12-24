import router from '@adonisjs/core/services/router'
import server from '@adonisjs/core/services/server'

server.errorHandler(() => import('#exceptions/handler'))

server.use([
  () => import('#middleware/container_bindings_middleware'),
  () => import('#middleware/security_headers_middleware'),
  () => import('#middleware/frontend_middleware'),
  () => import('@adonisjs/static/static_middleware'),
  () => import('#middleware/force_json_response_middleware'),
  () => import('#middleware/response_formatter_middleware'),
  () => import('#middleware/audit_middleware'),
  () => import('#middleware/rate_limit_middleware'),
  () => import('#middleware/origin_middleware'),
])

router.use([() => import('@adonisjs/core/bodyparser_middleware')])

export const middleware = router.named({
  signedIn: () => import('#middleware/signed_in_middleware'),
})
