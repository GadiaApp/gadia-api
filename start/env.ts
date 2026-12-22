/*
 |--------------------------------------------------------------------------
 | Environment variables service
 |--------------------------------------------------------------------------
 |
 | The `Env.create` method creates an instance of the Env service. The
 | service validates the environment variables and also cast values
 | to JavaScript data types.
 |
 */

import { Env } from '@adonisjs/core/env'
import { base64Key, base64Pem } from '#validators/env_rules'

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  HOST: Env.schema.string({ format: 'host' }),
  PORT: Env.schema.number(),
  APP_KEY: Env.schema.string(),
  APP_URL: Env.schema.string({ format: 'url', tld: false }),
  APP_VERSION: Env.schema.string.optional(),
  LOG_LEVEL: Env.schema.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),

  /*
   |----------------------------------------------------------
   | Database
   |----------------------------------------------------------
   */
  DB_HOST: Env.schema.string({ format: 'host' }),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string.optional(),
  DB_DATABASE: Env.schema.string(),

  /*
   |----------------------------------------------------------
   | Rate limiting
   |----------------------------------------------------------
   */
  LIMITER_STORE: Env.schema.enum(['database', 'memory'] as const),
  RATE_GLOBAL_POINTS: Env.schema.number.optional(),
  RATE_GLOBAL_DURATION: Env.schema.number.optional(),

  /*
   |----------------------------------------------------------
   | Sessions and MFA
   |----------------------------------------------------------
   */
  JWT_PRIVATE_KEY_BASE64: base64Pem('PRIVATE KEY'),
  JWT_PUBLIC_KEY_BASE64: base64Pem('PUBLIC KEY'),
  JWT_ACCESS_TTL_SECONDS: Env.schema.number.optional(),
  REFRESH_TTL_SECONDS: Env.schema.number.optional(),
  MFA_KEY_BASE64: base64Key(32),

  /*
   |----------------------------------------------------------
   | Audit log
   |----------------------------------------------------------
   */
  GDPR_RETENTION_DAYS: Env.schema.number.optional(),
  LOG_PII_STORE: Env.schema.boolean.optional(),
  LOG_PII_ENCRYPTION_KEY: Env.schema.string.optional(),
})
