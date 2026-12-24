import env from '#start/env'
import { defineConfig, drivers } from '@adonisjs/core/encryption'

/**
 * When APP_KEY changes, keep the old keys after the new one: existing values can
 * still be decrypted.
 */
export default defineConfig({
  default: 'gcm',
  list: {
    gcm: drivers.aes256gcm({
      id: 'gcm',
      keys: [env.get('APP_KEY')],
    }),
  },
})
