import env from '#start/env'
import { defineConfig } from '@adonisjs/lucid'
import { databaseTls } from '#services/database_tls'

const dbConfig = defineConfig({
  connection: 'postgres',
  connections: {
    postgres: {
      client: 'pg',
      connection: {
        host: env.get('DB_HOST'),
        port: env.get('DB_PORT'),
        user: env.get('DB_USER'),
        password: env.get('DB_PASSWORD'),
        database: env.get('DB_DATABASE'),
        ssl: databaseTls({
          enabled: env.get('DB_SSL'),
          host: env.get('DB_HOST'),
          ca: env.get('DB_SSL_CA_BASE64'),
        }),

        /**
         * Without it, a frozen server keeps the process waiting forever
         */
        connectionTimeoutMillis: 5000,
      },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },

      /**
       * Models are written by hand
       */
      schemaGeneration: { enabled: false },
    },
  },
})

export default dbConfig
