import { randomUUID } from 'node:crypto'

export interface Named {
  kind: string
  id: string
}

/**
 * A name, then the kind and the identifier of its owner
 */
export type NameRow = [string, string, string]

/**
 * Gives a random name to everything that leaves for the solver, and finds it
 * again in the answer. Each request has its own names, but the shape of a school
 * stays the same from one request to the next.
 */
export default class SolverNames {
  private given = new Map<string, string>()
  private owners = new Map<string, Named>()

  /**
   * The same thing always has the same name in a request. "kind" keeps apart the
   * things of different tables.
   */
  of(kind: string, id: string): string {
    const key = `${kind} ${id}`
    const known = this.given.get(key)
    if (known) return known
    const name = randomUUID()
    this.given.set(key, name)
    this.owners.set(name, { kind, id })
    return name
  }

  /**
   * Null for a name that Gadia never gave.
   */
  find(name: string): Named | null {
    return this.owners.get(name) ?? null
  }

  /**
   * Every name with its owner, to be kept until the answer.
   */
  list(): NameRow[] {
    return [...this.owners].map(([name, { kind, id }]) => [name, kind, id])
  }

  static from(rows: NameRow[]) {
    const names = new SolverNames()
    for (const [name, kind, id] of rows) {
      names.given.set(`${kind} ${id}`, name)
      names.owners.set(name, { kind, id })
    }
    return names
  }
}
