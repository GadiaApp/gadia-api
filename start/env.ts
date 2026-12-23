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
import {
  atLeastOne,
  base64Certificates,
  base64Key,
  base64Pem,
  timeZone,
  trustedProxies,
} from '#validators/env_rules'

const usesS3 = () => process.env.STORAGE_DISK === 's3'
const onlyForS3 = Env.schema.string.optionalWhen(() => !usesS3())

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  HOST: Env.schema.string({ format: 'host' }),
  PORT: Env.schema.number(),
  APP_KEY: base64Key(32),
  APP_URL: Env.schema.string({ format: 'url', tld: false }),
  APP_VERSION: Env.schema.string.optional(),
  TZ: timeZone,
  TRUSTED_PROXIES: trustedProxies,
  LOG_LEVEL: Env.schema.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),

  /*
   |----------------------------------------------------------
   | Database
   |----------------------------------------------------------
   */
  DB_HOST: Env.schema.string({ format: 'host' }),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string.optionalWhen(() => process.env.NODE_ENV !== 'production'),
  DB_DATABASE: Env.schema.string(),
  DB_SSL: Env.schema.enum.optional(['on', 'off'] as const),
  DB_SSL_CA_BASE64: base64Certificates(() => process.env.DB_SSL === 'on'),

  /*
   |----------------------------------------------------------
   | Rate limiting
   |----------------------------------------------------------
   */
  LIMITER_STORE: Env.schema.enum(['database', 'memory'] as const),
  RATE_GLOBAL_POINTS: atLeastOne,
  RATE_GLOBAL_DURATION: atLeastOne,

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
   | File storage
   |----------------------------------------------------------
   */
  STORAGE_DISK: Env.schema.enum(['local', 's3'] as const),
  STORAGE_PATH: Env.schema.string.optionalWhen(usesS3),
  S3_REGION: onlyForS3,
  S3_BUCKET: onlyForS3,
  S3_ACCESS_KEY_ID: onlyForS3,
  S3_SECRET_ACCESS_KEY: onlyForS3,
  S3_ENDPOINT: Env.schema.string.optional({ format: 'url', tld: false }),
  S3_FORCE_PATH_STYLE: Env.schema.boolean.optional(),

  /*
   |----------------------------------------------------------
   | Audit log
   |----------------------------------------------------------
   */
  GDPR_RETENTION_DAYS: atLeastOne,
  LOG_PII_STORE: Env.schema.boolean.optional(),
  LOG_PII_ENCRYPTION_KEY: Env.schema.string.optional(),
})
