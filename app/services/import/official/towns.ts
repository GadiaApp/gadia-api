import { readFileSync } from 'node:fs'

interface Town {
  name: string
  former?: string
}

const FILE = new URL('../../../../resources/towns/towns.tsv', import.meta.url)

/**
 * Most of the towns that merged and kept a code did it from this day.
 */
const MERGERS = '2016-01-01'

let towns: Map<string, Town> | undefined

function readTowns() {
  const lines = readFileSync(FILE, 'utf8').trimEnd().split('\n')
  return new Map(
    lines.map((line) => {
      const [code, name, former] = line.split('\t')
      return [code, { name, former }]
    })
  )
}

/**
 * Name of a town from its INSEE code. An identity card keeps the name of the
 * day of the birth, before a merger. Empty when the code is unknown.
 */
export function townName(code: string, birthDate: string | null): string {
  towns ??= readTowns()
  const town = towns.get(code.toUpperCase())
  if (!town) return ''
  const isBefore = birthDate !== null && birthDate < MERGERS
  return (isBefore && town.former) || town.name
}
