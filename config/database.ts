import env from '#start/env'
import { defineConfig } from '@adonisjs/lucid'
import { TABLES_WITHOUT_MODEL } from '#database/schema_rules'
import { databaseTls } from '#services/database_tls'

/**
 * The connection has a time limit: without it, a frozen server keeps the process
 * waiting forever. On the computer of a developer, each migration writes the
 * columns of the models again, in "database/schema.ts".
 */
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

        connectionTimeoutMillis: 5000,
      },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },

      schemaGeneration: {
        enabled: env.get('NODE_ENV') === 'development',
        outputPath: 'database/schema.ts',
        rulesPaths: ['./database/schema_rules.js'],
        excludeTables: TABLES_WITHOUT_MODEL,
      },
    },
  },
})

export default dbConfig
