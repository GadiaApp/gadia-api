import { withoutAccents } from '#services/login_name'

interface Searchable {
  whereRaw(sql: string, bindings: string[]): unknown
}

const FULL_NAME = `unaccent(lower(
  first_name || ' ' || last_name || ' ' || coalesce(usage_name, '')))`

const SHOWN_NAME = `unaccent(lower(
  first_name || ' ' || coalesce(nullif(usage_name, ''), last_name)))`

/**
 * Keeps the people whose names contain every word that was typed, in any order,
 * in a query on "people". Birth names are included: only for those who manage
 * the accounts and look for someone with their papers.
 */
export function matchNames(query: Searchable, typed: string) {
  matchWords(query, FULL_NAME, typed)
}

/**
 * Same search on the name that is shown: finding someone by their birth name
 * would tell it.
 */
export function matchShownNames(query: Searchable, typed: string) {
  matchWords(query, SHOWN_NAME, typed)
}

function matchWords(query: Searchable, name: string, typed: string) {
  for (const word of withoutAccents(typed).split(/[\s\p{C}]+/u)) {
    query.whereRaw(`${name} like ?`, [`%${word.replace(/[\\%_]/g, String.raw`\$&`)}%`])
  }
}
