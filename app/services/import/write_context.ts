import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import type SchoolYear from '#models/school_year'
import type {
  ImportPlan,
  ItemAction,
  ItemSubject,
  ItemValues,
  PlanItem,
  Ref,
} from '#services/import/plan_types'
import type { Rights } from '#services/rights_service'

/**
 * What an import writes, for whom, and the identifiers of the rows it has
 * already created
 */
export class WriteContext {
  private ids = new Map<Ref, string>()

  constructor(
    readonly plan: ImportPlan,
    readonly year: SchoolYear,
    readonly rights: Rights,
    readonly author: Author,
    readonly trx: TransactionClientContract
  ) {}

  pick(subject: ItemSubject, action: ItemAction): PlanItem[] {
    return this.plan.items.filter((item) => item.subject === subject && item.action === action)
  }

  created(ref: Ref | null, id: string) {
    this.ids.set(ref!, id)
  }

  isNew(ref: Ref) {
    return this.ids.has(ref)
  }

  idOf(ref: Ref | null | undefined): string {
    const id = ref?.startsWith('new:') ? this.ids.get(ref) : ref
    if (!id) throw new Error('The import refers to a row that it has not created')
    return id
  }
}

/**
 * The new value of a field, when the item changes it
 */
export const findChange = ({ changes = [] }: ItemValues, name: string) =>
  changes.find(({ field }) => field === name)
