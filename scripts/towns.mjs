import { readFileSync, writeFileSync } from 'node:fs'

/**
 * Writes resources/towns/towns.tsv from the "communes.json" of the package
 * @etalab/decoupage-administratif: node scripts/towns.mjs <communes.json>
 *
 * Each line has a code, a name, and the name before a merger when the new town
 * took the same code.
 */
const towns = new Map()
for (const { code, nom: name, type } of JSON.parse(readFileSync(process.argv[2], 'utf8'))) {
  const town = towns.get(code) ?? {}
  if (type === 'commune-actuelle' || type === 'arrondissement-municipal') town.name = name
  else town.former = name
  towns.set(code, town)
}

const lines = [...towns].sort().map(([code, { name, former }]) => {
  const isRenamed = name && former && name !== former
  return [code, name ?? former, ...(isRenamed ? [former] : [])].join('\t')
})
writeFileSync(new URL('../resources/towns/towns.tsv', import.meta.url), `${lines.join('\n')}\n`)
