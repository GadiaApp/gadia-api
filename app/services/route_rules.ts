interface ListedRoute {
  methods: string[]
  pattern: string
  middleware: { all(): Iterable<unknown> }
}

const isRule = (item: unknown) =>
  typeof item === 'object' && item !== null && 'name' in item && item.name === 'access'

/**
 * Refuses a route of the API that does not say who can use it, or says it
 * twice. A forgotten rule would otherwise open the route to everybody.
 */
export function assertRoutesHaveRules(routes: ListedRoute[]) {
  const wrong = routes
    .filter(({ pattern }) => /^\/api(\/|$)/.test(pattern))
    .filter(({ middleware }) => [...middleware.all()].filter(isRule).length !== 1)
    .map(({ methods, pattern }) => `${methods.join(',')} ${pattern}`)
  if (wrong.length > 0) {
    throw new Error(`These routes need exactly one access rule: ${wrong.join('; ')}`)
  }
}
