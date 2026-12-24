import app from '@adonisjs/core/services/app'
import { defineConfig, drivers, exponentialBackoff } from '@adonisjs/queue'

/**
 * Workers poll PostgreSQL. LISTEN/NOTIFY is left off on purpose: it does not
 * work behind a connection pooler.
 *
 * The folders of the jobs are absolute: relative ones would depend on where the
 * worker is started from.
 */
export default defineConfig({
  default: 'database',

  adapters: {
    database: drivers.database(),
  },

  worker: {
    concurrency: 5,
    timeout: '5m',
    maxStalledCount: 1,
    idleDelay: app.inTest ? '100ms' : '2s',
    stalledThreshold: app.inTest ? '2s' : '30s',
    stalledInterval: app.inTest ? '500ms' : '30s',
  },

  defaultJobOptions: {
    maxRetries: 3,
    retry: { backoff: exponentialBackoff({ baseDelay: '10s', maxDelay: '10m' }) },
    removeOnFail: { age: '30d' },
  },

  locations: [
    app.makePath('app/jobs/**/*.{ts,js}'),
    ...(app.inTest ? [app.makePath('tests/fixtures/jobs/**/*.{ts,js}')] : []),
  ],
})
