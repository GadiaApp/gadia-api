import env from '#start/env'
import { defineConfig, stores } from '@adonisjs/limiter'

/**
 * The database store is shared by every process of an instance, without any
 * service other than PostgreSQL. The memory store is for the tests.
 */
const limiterConfig = defineConfig({
  default: env.get('LIMITER_STORE'),
  stores: {
    database: stores.database({
      tableName: 'rate_limits',
    }),

    memory: stores.memory({}),
  },
})

export default limiterConfig

declare module '@adonisjs/limiter/types' {
  export interface LimitersList extends InferLimiters<typeof limiterConfig> {}
}
