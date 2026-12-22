import env from '#start/env'

export default {
  storePii: env.get('LOG_PII_STORE', false),
  piiEncryptionKey: env.get('LOG_PII_ENCRYPTION_KEY', ''),
  gdprRetentionDays: env.get('GDPR_RETENTION_DAYS', 180),
}
