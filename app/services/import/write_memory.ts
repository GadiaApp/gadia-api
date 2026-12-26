import type { ImportSource } from '#models/import'
import { NAMED_TEACHER, systemOf } from '#services/import/school_state'
import type { WriteContext } from '#services/import/write_context'

const ROWS_PER_QUERY = 500

interface Origin {
  person_id: string
  system: string
  value: string
}

function* inParts<Row>(rows: Row[]) {
  for (let start = 0; start < rows.length; start += ROWS_PER_QUERY) {
    yield rows.slice(start, start + ROWS_PER_QUERY)
  }
}

/**
 * Keeps what recognizes the same people and values in the next files. A person
 * has one number of each sort, and a number belongs to one person.
 */
export async function writeMemory(context: WriteContext, source: ImportSource) {
  const { plan, trx } = context
  const { values, numbers, teachers } = plan.memory

  const byNumber = new Map<string, Origin>()
  const byPerson = new Map<string, Origin>()
  for (const { ref, role, number: value } of numbers) {
    const origin = { person_id: context.idOf(ref), system: systemOf(role, source), value }
    const former = byNumber.get(`${origin.system} ${value}`)
    if (former) byPerson.delete(`${former.system} ${former.person_id}`)
    byNumber.set(`${origin.system} ${value}`, origin)
    byPerson.set(`${origin.system} ${origin.person_id}`, origin)
  }
  for (const part of inParts([...byPerson.values()])) {
    for (const system of new Set(part.map((origin) => origin.system))) {
      const own = part.filter((origin) => origin.system === system)
      await trx
        .from('person_origins')
        .where({ system })
        .where((known) =>
          known
            .whereIn(
              'person_id',
              own.map((origin) => origin.person_id)
            )
            .orWhereIn(
              'value',
              own.map((origin) => origin.value)
            )
        )
        .delete()
    }
  }
  const named = [...new Set(teachers.map((ref) => context.idOf(ref)))]
  const origins = [
    ...byPerson.values(),
    ...named.map((id) => ({ person_id: id, system: NAMED_TEACHER, value: id })),
  ]
  for (const part of inParts(origins)) {
    await trx.knexQuery().table('person_origins').insert(part).onConflict().ignore()
  }

  const digests = new Map(
    values.map(({ ref, field, digest }) => {
      const row = context.idOf(ref)
      return [`${row} ${field}`, { row_id: row, field, digest }]
    })
  )
  for (const part of inParts([...digests.values()])) {
    const query = trx.knexQuery().table('imported_values').insert(part)
    await query.onConflict(['row_id', 'field']).merge()
  }
}
