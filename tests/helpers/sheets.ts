import type { ApiClient } from '@japa/api-client'
import type Account from '#models/account'
import { TestBrowser } from '#tests/helpers/browser'

const NEW_PASSWORD = 'une phrase toute neuve'

/**
 * Prints the sheet of someone, as the school does
 */
export async function codeOfSheet(browser: TestBrowser, { personId }: Account) {
  const response = await browser.send('POST', '/api/accounts/codes', { personIds: [personId] })
  const [{ login, code }] = response.body().data
  return { login, code } as { login: string; code: string }
}

/**
 * Chooses a password with a sheet. Returns the browser, which is signed in.
 */
export async function useSheet(client: ApiClient, sheet: { login: string; code: string }) {
  const browser = new TestBrowser(client)
  const response = await browser.send('POST', '/api/auth/activation', {
    ...sheet,
    password: NEW_PASSWORD,
  })
  response.assertStatus(200)
  return browser
}
