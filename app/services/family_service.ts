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
   * Lists the children of the person, their own guardians, the brothers and
   * sisters on each side, and every guardian of all these pupils: the new
   * partner of a co-parent lives at the same address.
   */
  async relativesOf(personId: string): Promise<Set<string>> {
    const children = await this.pupilsOf([personId])
    const guardians = await this.guardiansOf([personId, ...children])
    const pupils = await this.pupilsOf([personId, ...guardians])
    const others = await this.guardiansOf(pupils)
    const relatives = new Set([...guardians, ...pupils, ...others])
    relatives.delete(personId)
    return relatives
  }

  private async pupilsOf(guardianIds: string[]): Promise<string[]> {
    const links = await this.links().whereIn('guardianId', guardianIds)
    return links.map(({ pupilId }) => pupilId)
  }

  private async guardiansOf(pupilIds: string[]): Promise<string[]> {
    const links = await this.links().whereIn('pupilId', pupilIds)
    return links.map(({ guardianId }) => guardianId)
  }

  private links() {
    return Guardianship.query({ client: this.trx })
  }
}
