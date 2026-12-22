/**
 * Relays PostgreSQL until the schema is read, then stops answering: login
 * works, but the first real query never ends.
 *
 * Usage: node freezing_proxy.mjs <listen port> <database host> <database port>
 */
import { connect, createServer } from 'node:net'

const [listenPort, host, port] = process.argv.slice(2)

createServer((client) => {
  const database = connect(Number(port), host)
  let frozen = false
  client.on('data', (chunk) => {
    frozen ||= chunk.includes('adonis_schema')
    if (!frozen) database.write(chunk)
  })
  database.on('data', (chunk) => client.write(chunk))
  client.on('error', () => database.destroy())
  client.on('close', () => database.destroy())
  database.on('error', () => client.destroy())
}).listen(Number(listenPort), '127.0.0.1')
