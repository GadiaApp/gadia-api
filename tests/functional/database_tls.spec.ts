import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import env from '#start/env'
import { databaseTls } from '#services/database_tls'
import { createCertificate, startTlsDatabase } from '#tests/helpers/tls_database'

const encode = (value: string) => Buffer.from(value).toString('base64')
const database = { host: env.get('DB_HOST'), port: env.get('DB_PORT') }

/**
 * Opens a connection with the given settings, and tells whether it works
 */
async function query(host: string, port: number, ca?: string) {
  db.manager.add('tls_test', {
    client: 'pg',
    connection: {
      host,
      port,
      user: env.get('DB_USER'),
      password: env.get('DB_PASSWORD'),
      database: env.get('DB_DATABASE'),
      ssl: databaseTls({ enabled: 'on', host, ca }),
    },
  })
  try {
    await db.connection('tls_test').rawQuery('select 1')
    return 'connected'
  } catch (error) {
    return (error as Error).message
  } finally {
    await db.manager.close('tls_test', true)
  }
}

test.group('Database | TLS', () => {
  test('connects to a server signed by the given authority: {host}')
    .with([
      { host: 'localhost', names: 'DNS:localhost' },
      { host: '127.0.0.1', names: 'IP:127.0.0.1' },
    ])
    .run(async ({ assert, cleanup }, { host, names }) => {
      const certificate = createCertificate(names)
      const server = await startTlsDatabase(certificate, database)
      cleanup(() => server.close())
      assert.equal(await query(host, server.port, encode(certificate.ca)), 'connected')
    })

  test('refuses a server signed by another authority', async ({ assert, cleanup }) => {
    const server = await startTlsDatabase(createCertificate('DNS:localhost'), database)
    cleanup(() => server.close())
    const other = createCertificate('DNS:localhost')
    assert.match(await query('localhost', server.port, encode(other.ca)), /certificate/)
    assert.match(await query('localhost', server.port), /certificate/)
  })

  test('refuses the certificate of another server: {host}')
    .with([
      { host: 'localhost', names: 'DNS:other.example.com' },
      { host: '127.0.0.1', names: 'DNS:localhost' },
    ])
    .run(async ({ assert, cleanup }, { host, names }) => {
      const certificate = createCertificate(names)
      const server = await startTlsDatabase(certificate, database)
      cleanup(() => server.close())
      const result = await query(host, server.port, encode(certificate.ca))
      assert.match(result, /does not match certificate/)
    })

  test('is not used unless it is enabled', ({ assert }) => {
    assert.isFalse(databaseTls({ enabled: 'off', host: 'localhost' }))
    assert.isFalse(databaseTls({ host: 'localhost' }))
  })
})
