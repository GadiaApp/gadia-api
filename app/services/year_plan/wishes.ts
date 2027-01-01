import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { PersonOutOfReach, PersonRefused } from '#exceptions/management_exceptions'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import { WishExists } from '#exceptions/year_plan_exceptions'
import PlacementWish, { type WishKind } from '#models/placement_wish'
import type Person from '#models/person'
import FamilyService from '#services/family_service'
import { openContent, sealContent } from '#services/import/sealed_content'
import { describeName } from '#services/names'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'
import { readPlacements } from '#services/year_placements'

interface WishInput {
  pupilIds: string[]
  kind: WishKind
  reason: string | null
}

type Log = (target: Target, grants: Grant[]) => Promise<void>

/**
 * The wishes of a year about pupils who are all in reach. Those about the family of the reader
 * are left out without a word.
 */
export async function readWishes(yearId: string, rights: Rights) {
  const placements = await readPlacements(yearId, rights)
  const classes = new Map(placements.map((one) => [one.id, one.formerClass?.name ?? null]))
  const wishes = await PlacementWish.query()
    .where('schoolYearId', yearId)
    .preload('firstPupil')
    .preload('secondPupil')
    .orderBy('createdAt', 'desc')
    .orderBy('id')
  const ids = wishes.flatMap(({ firstPupilId, secondPupilId }) => [firstPupilId, secondPupilId])
  const grants = await rights.explainEach('placement.prepare', [...new Set(ids)])
  const relatives = await new FamilyService().relativesOf(rights.personId)
  const isShown = (id: string) => grants.has(id) && id !== rights.personId && !relatives.has(id)
  const describe = (pupil: Person) => ({
    ...describeName(pupil),
    className: classes.get(pupil.id) ?? null,
  })
  return wishes
    .filter((wish) => isShown(wish.firstPupilId) && isShown(wish.secondPupilId))
    .map(({ id, kind, sealedReason, firstPupil, secondPupil }) => ({
      ...{ id, kind },
      reason: sealedReason && openContent(sealedReason).toString('utf8'),
      pupils: [firstPupil, secondPupil].map(describe),
    }))
}

async function checkPair(
  ids: string[],
  rights: Rights,
  trx: TransactionClientContract
): Promise<Map<string, Grant>> {
  const grants = await rights.explainEach('placement.prepare', ids, trx)
  const scope = new PersonScope(rights, trx)
  for (const id of ids) {
    if (!grants.has(id)) throw new PersonOutOfReach(id)
    await scope.refuseFamily(id)
  }
  return grants
}

/**
 * Keeps a wish, new or known. The year is locked: nobody adds the same pair meanwhile.
 */
async function keep(
  wish: PlacementWish,
  { pupilIds, kind, reason }: WishInput,
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const grants = await checkPair(pupilIds, rights, trx)
  const [firstPupilId, secondPupilId] = pupilIds.toSorted()
  const same = await PlacementWish.query({ client: trx })
    .where({ schoolYearId: wish.schoolYearId, firstPupilId, secondPupilId })
    .first()
  if (same && same.id !== wish.id) throw new WishExists()
  const sealedReason = reason ? sealContent(Buffer.from(reason, 'utf8')) : null
  await wish.merge({ firstPupilId, secondPupilId, kind, sealedReason }).save()
  for (const [id, grant] of grants) await log({ kind: 'pupil', id }, [grant])
  return { id: wish.id }
}

/**
 * Finds a wish and locks it. One that the person cannot read does not exist for them.
 */
async function lockWish(id: string, rights: Rights, trx: TransactionClientContract) {
  const wish = await PlacementWish.query({ client: trx }).where({ id }).forUpdate().first()
  if (!wish) throw new StructureNotFound()
  const { firstPupilId, secondPupilId, schoolYearId } = wish
  const grants = await checkPair([firstPupilId, secondPupilId], rights, trx).catch((error) => {
    throw error instanceof PersonRefused ? new StructureNotFound() : error
  })
  await lockOpenYear(schoolYearId, trx)
  return { wish, grants }
}

export async function addWish(
  yearId: string,
  input: WishInput,
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const { id: schoolYearId } = await lockOpenYear(yearId, trx)
  const wish = new PlacementWish().useTransaction(trx).merge({ schoolYearId })
  return keep(wish, input, rights, trx, log)
}

export async function changeWish(
  id: string,
  input: WishInput,
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const { wish } = await lockWish(id, rights, trx)
  return keep(wish, input, rights, trx, log)
}

export async function removeWish(
  id: string,
  rights: Rights,
  trx: TransactionClientContract,
  log: Log
) {
  const { wish, grants } = await lockWish(id, rights, trx)
  await wish.delete()
  for (const [pupilId, grant] of grants) await log({ kind: 'pupil', id: pupilId }, [grant])
}
