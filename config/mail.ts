import env from '#start/env'
import { readMailSettings } from '#services/mail_settings'

/**
 * Without any server, nothing is sent and the codes on paper do the work.
 */
export default {
  server: readMailSettings({
    host: env.get('SMTP_HOST'),
    port: env.get('SMTP_PORT'),
    security: env.get('SMTP_SECURITY'),
    user: env.get('SMTP_USER'),
    password: env.get('SMTP_PASSWORD'),
    from: env.get('MAIL_FROM'),
  }),
}
