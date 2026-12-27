import type { TestBrowser } from '#tests/helpers/browser'

type Request = Parameters<TestBrowser['send']>

/**
 * Sends a request, and returns its refusal or null
 */
export async function codeOf(browser: TestBrowser, ...request: Request): Promise<string | null> {
  const response = await browser.send(...request)
  return response.body().error?.code ?? null
}

/**
 * Sends a request that has to succeed, and returns its answer
 */
export async function dataOf(browser: TestBrowser, ...request: Request) {
  const response = await browser.send(...request)
  response.assertStatus(200)
  return response.body().data
}

/**
 * Reads a part of an answer
 */
export async function pick<Part>(answer: Promise<any>, read: (got: any) => Part): Promise<Part> {
  return read(await answer)
}
