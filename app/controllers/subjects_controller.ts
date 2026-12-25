import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Subject from '#models/subject'
import { byLabel } from '#services/names'
import { changeStructure, removeRow, updateRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import {
  COLOURS,
  newSubjectValidator,
  SHORT_NAME_LENGTH,
  subjectChangeValidator,
} from '#validators/structure'

const shorten = (name: string) => Array.from(name).slice(0, SHORT_NAME_LENGTH).join('').trim()

/**
 * Picks the first of the colours that the fewest subjects have.
 */
async function pickColour(client: TransactionClientContract) {
  const uses = Array.from({ length: COLOURS }, () => 0)
  for (const { colour } of await Subject.query({ client }).select('colour')) uses[colour - 1]++
  return uses.indexOf(Math.min(...uses)) + 1
}

export default class SubjectsController {
  async index() {
    const subjects = await Subject.all()
    return subjects
      .map(({ id, name, shortName, code, colour, isActive }) => ({
        id,
        name,
        shortName,
        code,
        colour,
        isActive,
      }))
      .sort(byLabel)
  }

  async create(ctx: HttpContext) {
    const { name, shortName, colour, ...rest } =
      await ctx.request.validateUsing(newSubjectValidator)
    return changeStructure(ctx, async (trx) => {
      const values = {
        ...rest,
        name,
        shortName: shortName ?? shorten(name),
        colour: colour ?? (await pickColour(trx)),
      }
      const { id } = await Subject.create(values, { client: trx })
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(subjectChangeValidator)
    return updateRow(ctx, Subject, params.id, values)
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    return removeRow(ctx, Subject, params.id)
  }
}
