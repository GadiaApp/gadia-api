type DatabaseTls = { enabled?: 'on' | 'off'; host: string; ca?: string }

/**
 * TLS settings of the database client. There is no "encrypted but not
 * verified" mode: anyone on the way could then read everything.
 */
export function databaseTls({ enabled, host, ca }: DatabaseTls) {
  if (enabled !== 'on') return false

  return {
    rejectUnauthorized: true,
    /**
     * Without it, the certificate of an address such as 10.0.0.5 would be
     * compared to "localhost"
     */
    host,
    ...(ca ? { ca: Buffer.from(ca, 'base64').toString('utf8') } : {}),
  }
}
