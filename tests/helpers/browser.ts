import type { ApiClient, ApiRequest } from '@japa/api-client'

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
    const request = this.prepare(method, url)
    for (const [name, value] of Object.entries(headers)) request.header(name, value)
    if (body) request.json(body)
    return this.finish(request)
  }

  /**
   * Opens an address as a link does, and returns where the answer sends the browser
   */
  async visit(url: string): Promise<string | null> {
    const { pathname, search } = new URL(url, 'http://localhost')
    const response = await this.finish(this.prepare('GET', pathname + search).redirects(0))
    return response.headers().location ?? null
  }

  /**
   * Sends what a form or another server sends
   */
  async submit(url: string, fields: Record<string, string>) {
    return this.finish(this.prepare('POST', url).form(fields))
  }

  async upload(method: Method, url: string, field: string, content: Buffer, filename: string) {
    return this.finish(this.prepare(method, url).file(field, content, { filename }))
  }

  /**
   * Sends several files in the same field
   */
  async uploadAll(method: Method, url: string, field: string, contents: Buffer[]) {
    const request = this.prepare(method, url)
    for (const [index, content] of contents.entries())
      request.file(field, content, { filename: `${index}.pdf` })
    return this.finish(request)
  }

  private prepare(method: Method, url: string) {
    requests++
    const address = this.address ?? `203.0.${requests >> 8}.${requests & 255}`
    const request = this.client.request(url, method).header('X-Forwarded-For', address)
    const cookies = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    if (cookies) request.header('Cookie', cookies)
    return request
  }

  private async finish(request: ApiRequest) {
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
