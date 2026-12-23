import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TLSSocket } from 'node:tls'

/**
 * Creates an authority, and a certificate signed by it for the given names,
 * such as "DNS:localhost" or "IP:127.0.0.1"
 */
export function createCertificate(names: string) {
  const folder = mkdtempSync(join(tmpdir(), 'gadia-tls-'))
  const path = (name: string) => join(folder, name)
  const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe' })
  const newKey = ['-newkey', 'rsa:2048', '-nodes']

  try {
    writeFileSync(path('extensions'), `subjectAltName=${names}`)
    openssl(
      ...['req', '-x509', '-sha256', ...newKey, '-days', '2', '-subj', '/CN=Test authority'],
      ...['-keyout', path('ca.key'), '-out', path('ca.pem')]
    )
    openssl(
      ...['req', '-new', ...newKey, '-subj', '/CN=database'],
      ...['-keyout', path('key.pem'), '-out', path('request')]
    )
    openssl(
      ...[
        'x509',
        '-req',
        '-sha256',
        '-in',
        path('request'),
        '-CA',
        path('ca.pem'),
        '-CAkey',
        path('ca.key'),
      ],
      ...[
        '-set_serial',
        '1',
        '-days',
        '2',
        '-extfile',
        path('extensions'),
        '-out',
        path('cert.pem'),
      ]
    )
    const read = (name: string) => readFileSync(path(name), 'utf8')
    return { ca: read('ca.pem'), cert: read('cert.pem'), key: read('key.pem') }
  } finally {
    rmSync(folder, { recursive: true })
  }
}

/**
 * Puts TLS in front of the test database, as a PostgreSQL server would do it:
 * the client asks for it first, and the server accepts with "S"
 */
export async function startTlsDatabase(
  certificate: { cert: string; key: string },
  database: { host: string; port: number }
) {
  const sockets = new Set<Socket>()
  const server = createServer((client) => {
    sockets.add(client)
    client.on('error', () => client.destroy())
    client.once('data', () => {
      client.write('S')
      const secure = new TLSSocket(client, { isServer: true, ...certificate })
      const target = connect(database)
      sockets.add(target)
      secure.on('error', () => target.destroy())
      target.on('error', () => secure.destroy())
      secure.pipe(target).pipe(secure)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
