import type { ApiClient } from '@japa/api-client'

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

let requests = 0

/**
 * Keeps the cookies from one request to the next, like a browser. Each request
 * comes from another address, unless one is given: the limit by address is very
 * low in the tests.
 */
export class TestBrowser {
  readonly cookies = new Map<string, string>()

  /**
   * Lines received with the last answer
   */
  setCookies: string[] = []

  constructor(
    private client: ApiClient,
    private address?: string
  ) {}

  async send(method: Method, url: string, body?: object, headers: Record<string, string> = {}) {
    requests++
    const address = this.address ?? `203.0.${requests >> 8}.${requests & 255}`
    const request = this.client.request(url, method).header('X-Forwarded-For', address)
    const cookies = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    if (cookies) request.header('Cookie', cookies)
    for (const [name, value] of Object.entries(headers)) request.header(name, value)
    if (body) request.json(body)

    const response = await request
    this.setCookies = [response.headers()['set-cookie'] ?? []].flat()
    for (const line of this.setCookies) this.store(line)
    return response
  }

  private store(line: string) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!
    if (value === '' || /Max-Age=-/.test(line)) this.cookies.delete(name)
    else this.cookies.set(name, value)
  }
}
