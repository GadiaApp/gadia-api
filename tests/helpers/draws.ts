/**
 * The same seed always gives the same draws: a failure can be run again.
 */
export function createDraws(seed: number) {
  let state = seed * 2654435761
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
  const below = (count: number) => Math.floor(next() * count)
  const pick = <Item>(items: readonly Item[]) => items[below(items.length)]
  const some = <Item>(items: readonly Item[], chance: number) => items.filter(() => next() < chance)
  return { below, pick, some, chance: (part: number) => next() < part }
}
