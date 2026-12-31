import { Env } from '@adonisjs/core/env'
import {
  atLeastOne,
  base64Certificates,
  base64Key,
  logRetention,
  publicUrl,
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
  APP_URL: publicUrl,
  APP_VERSION: Env.schema.string.optional(),
  TZ: timeZone,
  TRUSTED_PROXIES: trustedProxies,
  LOG_LEVEL: Env.schema.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),

  DB_HOST: Env.schema.string({ format: 'host' }),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string.optionalWhen(() => process.env.NODE_ENV !== 'production'),
  DB_DATABASE: Env.schema.string(),
  DB_SSL: Env.schema.enum.optional(['on', 'off'] as const),
  DB_SSL_CA_BASE64: base64Certificates(() => process.env.DB_SSL === 'on'),

  LIMITER_STORE: Env.schema.enum(['database', 'memory'] as const),
  RATE_GLOBAL_POINTS: atLeastOne,
  RATE_GLOBAL_DURATION: atLeastOne,

  MFA_KEY_BASE64: base64Key(32),

  STORAGE_DISK: Env.schema.enum(['local', 's3'] as const),
  STORAGE_PATH: Env.schema.string.optionalWhen(usesS3),
  S3_REGION: onlyForS3,
  S3_BUCKET: onlyForS3,
  S3_ACCESS_KEY_ID: onlyForS3,
  S3_SECRET_ACCESS_KEY: onlyForS3,
  S3_ENDPOINT: Env.schema.string.optional({ format: 'url', tld: false }),
  S3_FORCE_PATH_STYLE: Env.schema.boolean.optional(),

  SMTP_HOST: Env.schema.string.optional(),
  SMTP_PORT: Env.schema.number.optional(),
  SMTP_SECURITY: Env.schema.enum.optional(['starttls', 'tls', 'none'] as const),
  SMTP_USER: Env.schema.string.optional(),
  SMTP_PASSWORD: Env.schema.string.optional(),
  MAIL_FROM: Env.schema.string.optional(),

  TYPST_PATH: Env.schema.string.optional(),

  SOLVER_URL: Env.schema.string.optional(),
  SOLVER_KEY: Env.schema.string.optional(),

  METEO_FRANCE_KEY: Env.schema.string.optional(),

  LOG_RETENTION_DAYS: logRetention,
})
