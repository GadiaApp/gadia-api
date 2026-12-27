import type { ApiClient } from '@japa/api-client'
import { TestBrowser } from '#tests/helpers/browser'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'

type Panel = { kind: string; settings?: object }

/**
 * A page that always shows, with one panel unless several are given
 */
export const pageOf = (panels: Panel | Panel[], values: object = {}) => {
  const list = [panels].flat()
  return {
    layout: ['one', 'two', 'three'][list.length - 1],
    seconds: 15,
    moment: 'always',
    fromMinute: null,
    untilMinute: null,
    panels: list.map(({ kind, settings = {} }) => ({ kind, settings })),
    ...values,
  }
}

export const HALL = {
  place: null,
  roomId: null,
  orientation: 'landscape',
  theme: 'light',
  darkFromMinute: null,
  darkUntilMinute: null,
  academy: null,
  isStill: false,
  showsTeachers: false,
  onFromMinute: null,
  onUntilMinute: null,
}

/**
 * Links a display as a school does: it shows a code, that somebody types.
 */
export async function linkDisplay(client: ApiClient, manager: TestBrowser, values: object = {}) {
  const screen = new TestBrowser(client)
  const { code } = await dataOf(screen, 'POST', '/api/display/code')
  const { id } = await dataOf(manager, 'POST', '/api/displays', {
    code,
    name: 'Hall',
    place: null,
    kind: 'hall',
    roomId: null,
    ...values,
  })
  const url = `/api/displays/${id}`
  const describe = async () => {
    const all = await dataOf(manager, 'GET', '/api/displays')
    return all.find((one: any) => one.id === id)
  }
  const save = async (pages: object[], changes: object = {}, browser = manager) => {
    const { version, name } = await describe()
    return codeOf(browser, 'PUT', url, { ...HALL, name, version, pages, ...changes })
  }
  const read = (query = '') => dataOf(screen, 'GET', `/api/display${query}`)
  return { id, url, screen, describe, save, read }
}

/**
 * Somebody of the management, and a display that they have linked
 */
export async function createDisplay(client: ApiClient) {
  const manager = await signInStaff(client, 'management')
  return { manager, ...(await linkDisplay(client, manager.browser)) }
}

const MESSAGE = {
  title: 'Photos',
  text: 'Lundi au CDI',
  place: 'header',
  startsOn: '2026-10-01',
  startMinute: 0,
  endsOn: '2026-10-08',
  endMinute: 1080,
  displayIds: [] as string[],
}

export const messageOf = (values: object = {}) => ({ ...MESSAGE, ...values })
export const urgentOf = (values: object = {}) =>
  messageOf({
    place: 'urgent',
    startsOn: null,
    startMinute: null,
    endsOn: null,
    endMinute: null,
    ...values,
  })
