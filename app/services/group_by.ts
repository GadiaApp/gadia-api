/**
 * Sorts rows by a key once, then finds those of each key without reading them
 * all again
 */
export function groupBy<Row>(rows: Row[], keyOf: (row: Row) => string) {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return (key: string) => groups.get(key) ?? []
}
