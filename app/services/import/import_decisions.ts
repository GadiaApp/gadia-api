import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  DecisionUnknown,
  ImportBusy,
  ImportClosed,
  PreviewChanged,
  PreviewOfColleague,
} from '#exceptions/import_exceptions'
import CheckImportJob from '#jobs/check_import_job'
import type { GuardianAccess } from '#models/guardianship'
import Import, { isBusy, isOpen } from '#models/import'
import ImportItem from '#models/import_item'
import SchoolYear from '#models/school_year'
import { ACCESSES, isLastDay } from '#services/import/values'
import { inTransaction } from '#services/queue_service'
import { lockRow } from '#services/structure_change'

const DECIDED = ['doubt', 'conflict', 'absent', 'add']

export interface Decision {
  key: string

  /**
   * Null takes the answer back
   */
  choice: string | null
}

/**
 * Locks an import whose preview this person has asked for.
 */
export async function lockPreview(id: string, readerId: string, client: TransactionClientContract) {
  const found = await lockRow(Import, id, client)
  if (!isOpen(found.state) || found.expiresAt <= DateTime.now()) throw new ImportClosed()
  if (isBusy(found.state)) throw new ImportBusy()
  if (found.state !== 'ready') throw new PreviewChanged()
  if (found.checkerId !== readerId) throw new PreviewOfColleague()
  return found
}

const queryWaitingAccesses = (importId: string, client?: TransactionClientContract) =>
  ImportItem.query({ client })
    .where({ importId, subject: 'link', action: 'add' })
    .whereRaw(`"values"->>'access' is null`)

export interface WaitingAccess {
  proposed: GuardianAccess | null
  count: number
}

/**
 * How many new guardians will see nothing, by the access that the file asks for
 */
export async function countWaitingAccesses(importId: string): Promise<WaitingAccess[]> {
  const rows = await queryWaitingAccesses(importId)
    .select(db.raw(`"values"->>'proposed' as proposed`))
    .count('* as total')
    .groupByRaw(`"values"->>'proposed'`)
    .pojo<{ proposed: GuardianAccess | null; total: string }>()
  return rows.map(({ proposed, total }) => ({ proposed, count: Number(total) }))
}

/**
 * Keeps the answers of the school to a preview, which is then calculated again:
 * a pupil who is recognized changes the lines of their guardians.
 */
export default class ImportDecisions {
  constructor(private client: TransactionClientContract) {}

  /**
   * "acceptAccess" gives this access to all the new guardians for whom the file
   * asks for it, except those who already have an answer.
   */
  async decide(
    id: string,
    readerId: string,
    { decisions = [], acceptAccess }: { decisions?: Decision[]; acceptAccess?: GuardianAccess }
  ) {
    const { client } = this
    const found = await lockPreview(id, readerId, client)
    await this.checkChoices(found, decisions)
    const accepted = acceptAccess ? await this.listProposed(id, acceptAccess) : []
    const answers = new Map([...accepted, ...decisions].map(({ key, choice }) => [key, choice]))

    await client
      .from('import_decisions')
      .where('import_id', id)
      .whereIn('key', [...answers.keys()])
      .delete()
    const rows = [...answers].flatMap(([key, choice]) =>
      choice === null ? [] : [{ import_id: id, key, choice }]
    )
    if (rows.length > 0) await client.table('import_decisions').multiInsert(rows)
    await found.merge({ state: 'checking', failure: null }).save()
    await CheckImportJob.dispatch({ importId: id }).with(inTransaction(client))
  }

  private async listProposed(importId: string, access: GuardianAccess): Promise<Decision[]> {
    const items = await queryWaitingAccesses(importId, this.client)
      .whereRaw(`"values"->>'proposed' = ?`, [access])
      .select('key')
    return items.map(({ key }) => ({ key, choice: access }))
  }

  private async checkChoices({ id, schoolYearId }: Import, decisions: Decision[]) {
    const { client } = this
    const { endsOn } = await SchoolYear.findOrFail(schoolYearId, { client })
    const items = await ImportItem.query({ client })
      .where('importId', id)
      .whereIn('action', DECIDED)
      .whereIn(
        'key',
        decisions.map(({ key }) => key)
      )
    const byKey = new Map(items.map((item) => [item.key, item]))
    for (const { key, choice } of decisions) {
      const item = byKey.get(key)
      if (!item || (choice !== null && !isChoice(item, choice, endsOn))) throw new DecisionUnknown()
    }
  }
}

function isChoice({ subject, action, values }: ImportItem, choice: string, yearEndsOn: string) {
  if (action === 'conflict') return choice === 'file' || choice === 'school'
  if (action === 'absent') return choice === 'keep' || isLastDay(choice, values.since!, yearEndsOn)
  if (action === 'add') return subject === 'link' && (ACCESSES as string[]).includes(choice)
  if (subject === 'lesson') {
    const isListed = (values.choices ?? []).some(({ ref }) => ref === choice)
    return isListed || choice === 'skip' || (choice === 'new' && values.canCreate === true)
  }
  const isCandidate = (values.candidates ?? []).some(({ ref }) => ref === choice)
  return isCandidate || choice === 'new' || choice === 'skip'
}
