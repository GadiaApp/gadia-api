import { withoutAccents } from '#services/login_name'

interface Searchable {
  whereRaw(sql: string, bindings: string[]): unknown
}

const FULL_NAME = `unaccent(lower(
  first_name || ' ' || last_name || ' ' || coalesce(usage_name, '')))`

/**
 * Keeps the people whose names contain every word that was typed, in any order,
 * in a query on "people".
 */
export function matchNames(query: Searchable, typed: string) {
  for (const word of withoutAccents(typed).split(/[\s\p{C}]+/u)) {
    query.whereRaw(`${FULL_NAME} like ?`, [`%${word.replace(/[\\%_]/g, String.raw`\$&`)}%`])
  }
}
