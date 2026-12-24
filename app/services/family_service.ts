import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Guardianship from '#models/guardianship'

/**
 * Tells who belongs to the family of a person who works at the school. Neither
 * the dates nor the access of the links count: a parent who lost their access
 * is the first one to keep away.
 */
export default class FamilyService {
  constructor(private trx?: TransactionClientContract) {}

  /**
   * Lists those who share a child with the person.
   */
  async coParentsOf(personId: string): Promise<Set<string>> {
    const children = await this.pupilsOf([personId])
    const links = await this.links()
      .whereIn('pupilId', [...children])
      .whereNot('guardianId', personId)
    return new Set(links.map(({ guardianId }) => guardianId))
  }

  /**
   * Lists the children of the person, their other guardians, and the
   * half-siblings.
   */
  async relativesOf(personId: string): Promise<Set<string>> {
    const coParents = await this.coParentsOf(personId)
    const pupils = await this.pupilsOf([personId, ...coParents])
    return new Set([...coParents, ...pupils])
  }

  private async pupilsOf(guardianIds: string[]): Promise<Set<string>> {
    const links = await this.links().whereIn('guardianId', guardianIds)
    return new Set(links.map(({ pupilId }) => pupilId))
  }

  private links() {
    return Guardianship.query({ client: this.trx })
  }
}
