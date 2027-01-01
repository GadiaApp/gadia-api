import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { LucidModel, ModelAttributes } from '@adonisjs/lucid/types/model'
import type { Target } from '#contracts/logs'
import type { Action, Grant } from '#contracts/rights'
import { AbsenceNotFound, LessonNotFound } from '#exceptions/day_exceptions'
import {
  ExemptionOverlap,
  RollCallPartial,
  SendingKnown,
  StatementNotFound,
} from '#exceptions/attendance_exceptions'
import { ImportOpen } from '#exceptions/import_exceptions'
import { CalculationOpen } from '#exceptions/solver_exceptions'
import { PersonRefused } from '#exceptions/management_exceptions'
import {
  EntryNotFound,
  IncidentNotFound,
  MeasureNotFound,
  PlanNotFound,
} from '#exceptions/record_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import {
  ChangedMeanwhile,
  CodeTaken,
  InUse,
  LastingGain,
  NameTaken,
  PartRefused,
  ReferenceNotFound,
  StructureNotFound,
  TeacherRefused,
  TeachingOverlap,
  TermsOverlap,
  YearsOverlap,
} from '#exceptions/structure_exceptions'

const FOREIGN_KEY = '23503'

const REFUSALS: Record<string, new () => Error> = {
  imports_one_open: ImportOpen,
  calculations_one_open: CalculationOpen,
  study_calls_held_on_start_minute_end_minute_place_unique: ChangedMeanwhile,
  roll_call_submissions_pkey: SendingKnown,
  subjects_code_unique: CodeTaken,
  subjects_elective_whole: PartRefused,
  school_years_overlap: YearsOverlap,
  terms_overlap: TermsOverlap,
  exemptions_overlap: ExemptionOverlap,
  teachings_teacher_id_course_id_overlap: TeachingOverlap,
}

/**
 * Turns the refusal of PostgreSQL into one that the screens understand
 */
function translate(error: any, MissingLink: new () => Error): unknown {
  const constraint = String(error?.constraint ?? '')
  const Refusal = /_name_(any_case|unique)$/.test(constraint) ? NameTaken : REFUSALS[constraint]
  if (Refusal) return new Refusal()
  return error?.code === FOREIGN_KEY ? new MissingLink() : error
}

interface Logged {
  action: Action
  kind: Target['kind']

  /**
   * Missing for a creation
   */
  id?: string

  /**
   * The rights that were really used. Missing for all those of the action.
   */
  grants?: () => Iterable<Grant>
}

/**
 * Leaves a line when somebody tries to give pupils to someone who cannot have
 * them, or to change a lesson that is not theirs to change.
 */
function logRefusal(ctx: HttpContext, target: Target, error: unknown) {
  if (error instanceof PersonRefused) ctx.accessed({ kind: 'person', id: error.personId }, [])
  const isRefused = [
    LastingGain,
    TeacherRefused,
    LessonNotFound,
    AbsenceNotFound,
    PupilNotFound,
    RollCallPartial,
    SendingKnown,
    StatementNotFound,
    IncidentNotFound,
    MeasureNotFound,
    EntryNotFound,
    PlanNotFound,
  ].some((Refusal) => error instanceof Refusal)
  if (isRefused) ctx.accessed(target, [])
}

/**
 * Writes a part of the structure of the school with its line in the log, or
 * nothing at all. Without an identifier, the line is about several rows.
 */
export async function changeStructure<Result extends { id: string | null }>(
  ctx: HttpContext,
  write: (trx: TransactionClientContract) => Promise<Result>,
  MissingLink: new () => Error = ReferenceNotFound,
  { action, kind, id, grants: listUsed }: Logged = { action: 'structure.manage', kind: 'structure' }
): Promise<Result> {
  try {
    return await db.transaction(async (trx) => {
      const result = await write(trx)
      const grants = listUsed ? [...listUsed()] : ctx.signedIn.rights.of(action)
      await ctx.changed(trx, { kind, id: result.id }, grants)
      return result
    })
  } catch (error) {
    logRefusal(ctx, { kind, id: id ?? null }, error)
    throw translate(error, MissingLink)
  }
}

/**
 * Two changes of the same row wait for each other.
 */
export async function lockRow<Model extends LucidModel>(
  model: Model,
  id: string,
  client: TransactionClientContract
): Promise<InstanceType<Model>> {
  const row = await model.query({ client }).where('id', id).forUpdate().first()
  if (!row) throw new StructureNotFound()
  return row as InstanceType<Model>
}

/**
 * Changes the given fields of a row, and leaves the others.
 */
export async function updateRow<Model extends LucidModel>(
  ctx: HttpContext,
  model: Model,
  id: string,
  values: Partial<ModelAttributes<InstanceType<Model>>>
) {
  await changeStructure(ctx, async (trx) => {
    const row = await lockRow(model, id, trx)
    await row.merge(values as any).save()
    return { id }
  })
  return null
}

/**
 * Deletes a row that nothing uses.
 */
export async function removeRow(ctx: HttpContext, model: LucidModel, id: string) {
  await changeStructure(
    ctx,
    async (trx) => {
      const row = await lockRow(model, id, trx)
      await row.delete()
      return { id }
    },
    InUse
  )
  return null
}
