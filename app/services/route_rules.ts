import { GRAVE_ROUTES } from '#contracts/mfa'

interface ListedRoute {
  methods: string[]
  pattern: string
  middleware: { all(): Iterable<unknown> }
}

const isRule = (item: unknown) =>
  typeof item === 'object' && item !== null && 'name' in item && item.name === 'access'

/**
 * Refuses to start when a grave change was renamed: it would no longer ask for a
 * proof.
 */
export function assertGraveRoutesExist(routes: ListedRoute[]) {
  const known = new Set(
    routes.flatMap(({ methods, pattern }) => methods.map((method) => `${method} ${pattern}`))
  )
  const missing = GRAVE_ROUTES.filter((route) => !known.has(route))
  if (missing.length > 0) throw new Error(`These grave routes do not exist: ${missing.join('; ')}`)
}

/**
 * Refuses a route that does not say who can use it, or says it
 * twice. A forgotten rule would otherwise open the route to everybody.
 */
export function assertRoutesHaveRules(routes: ListedRoute[]) {
  if (routes.length === 0) throw new Error('The API has no route')

  const wrong = routes
    .filter(({ middleware }) => [...middleware.all()].filter(isRule).length !== 1)
    .map(({ methods, pattern }) => `${methods.join(',')} ${pattern}`)
  if (wrong.length > 0) {
    throw new Error(`These routes need exactly one access rule: ${wrong.join('; ')}`)
  }
}
