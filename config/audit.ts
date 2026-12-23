import env from '#start/env'

export default {
  gdprRetentionDays: env.get('GDPR_RETENTION_DAYS', 180),
}
