/**
 * PostgreSQL quotes the value it refuses in the message of its errors:
 * classes 22 (wrong value) and 23 (broken constraint). That value was typed by
 * a person, and must not reach the logs.
 */
const QUOTES_VALUES = /^2[23][0-9A-Z]{3}$/

type AnyError = Error & Record<string, unknown>

/**
 * Lists an error, its causes and the errors it groups
 */
function flatten(error: unknown, found = new Set<AnyError>()) {
  if (!(error instanceof Error) || found.has(error as AnyError)) return found
  found.add(error as AnyError)
  flatten(error.cause, found)
  if (error instanceof AggregateError) for (const item of error.errors) flatten(item, found)
  return found
}

/**
 * Separates the message from the frames. A value on several lines can look like
 * frames: the lines that come from the message are left out.
 */
function splitStack(error: Error) {
  const stack = error.stack ?? ''
  const start = stack.search(/(\n\s+at [^\n]+)+\s*$/)
  if (start === -1) return { header: stack, frames: '' }

  const frames = stack
    .slice(start)
    .split('\n')
    .filter((line) => line.trim() === '' || !error.message.includes(line.trim()))
    .join('\n')
  return { header: stack.slice(0, start), frames }
}

/**
 * Names of the database objects, never the detail nor the context
 */
function describe(error: AnyError) {
  const names = ['table', 'column', 'constraint'].flatMap((key) =>
    typeof error[key] === 'string' ? `${key} ${error[key]}` : []
  )
  return `Database error ${error.code}${names.length > 0 ? ` (${names.join(', ')})` : ''}`
}

/**
 * Returns the error to write in the logs, and a function that removes the same
 * values from a text. Without such a value, the error is returned as it is.
 */
export function hideValues(error: unknown) {
  const replacements = [...flatten(error)]
    .filter(({ code }) => typeof code === 'string' && QUOTES_VALUES.test(code))
    .flatMap((item) => {
      const header = splitStack(item).header.replace(`${item.name}: `, '')
      return [item.message, header].map((text) => ({ text, by: describe(item), item }))
    })
    .filter(({ text }) => text !== '')
    .sort((a, b) => b.text.length - a.text.length)

  if (replacements.length === 0) return { error, clean: (text: string) => text }

  const unsafe = new Map(replacements.map(({ item, by }) => [item, by]))
  const clean = (text: string) =>
    replacements.reduce((result, { text: secret, by }) => result.replaceAll(secret, by), text)

  const copies = new Map<AnyError, Error>()
  const copy = (value: unknown): unknown => {
    if (!(value instanceof Error)) return undefined
    const source = value as AnyError
    if (copies.has(source)) return copies.get(source)

    const message = unsafe.get(source) ?? clean(source.message)
    const result =
      source instanceof AggregateError ? new AggregateError([], message) : new Error(message)
    copies.set(source, result)
    const { code, status } = source
    Object.assign(result, code !== undefined && { code }, status !== undefined && { status })
    result.name = source.name
    result.stack = `${source.name}: ${message}${splitStack(source).frames}`
    if (source.cause instanceof Error) result.cause = copy(source.cause)
    if (source instanceof AggregateError) {
      ;(result as AggregateError).errors = source.errors.map(copy)
    }
    return result
  }
  return { error: copy(error), clean }
}

export function safeError(error: unknown): unknown {
  return hideValues(error).error
}
