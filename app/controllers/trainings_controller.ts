import type { HttpContext } from '@adonisjs/core/http'
import { InUse, ReferenceNotFound } from '#exceptions/structure_exceptions'
import Group from '#models/group'
import Training from '#models/training'
import GroupManager from '#services/group_manager'
import { changeStructure } from '#services/structure_change'
import {
  addTraining,
  changeTraining,
  readOffers,
  removeTraining,
  setOffers,
} from '#services/trainings'
import { idValidator } from '#validators/id'
import {
  classTrainingsValidator,
  newTrainingValidator,
  trainingChangeValidator,
  trainingOffersValidator,
} from '#validators/trainings'

/**
 * Ways to follow a level, and those that the classes of a year have
 */
export default class TrainingsController {
  async index() {
    const trainings = await Training.query().orderBy('name')
    const offers = await readOffers()
    return trainings.map(({ id, levelId, name, shortName, hasElectives, isDefault, nextId }) => ({
      ...{ id, levelId, name, shortName, hasElectives, isDefault, nextId },
      electiveIds: offers(id, 'elective'),
      optionIds: offers(id, 'option'),
    }))
  }

  async create(ctx: HttpContext) {
    const {
      params,
      nextId = null,
      shortName = null,
      ...values
    } = await ctx.request.validateUsing(newTrainingValidator)
    return changeStructure(ctx, async (trx) => {
      const { id } = await addTraining(params.id, { ...values, nextId, shortName }, trx)
      return { id }
    })
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(trainingChangeValidator)
    await changeStructure(ctx, async (trx) => {
      await changeTraining(params.id, values, trx)
      return { id: params.id }
    })
    return null
  }

  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await removeTraining(params.id, trx)
        return { id: params.id }
      },
      InUse
    )
    return null
  }

  async setOffers(ctx: HttpContext) {
    const { params, ...offers } = await ctx.request.validateUsing(trainingOffersValidator)
    await changeStructure(ctx, async (trx) => {
      await setOffers(params.id, offers, trx)
      return { id: params.id }
    })
    return null
  }

  async classes({ request, showsNobody }: HttpContext) {
    showsNobody()
    const { params } = await request.validateUsing(idValidator)
    const classes = await Group.query()
      .where({ schoolYearId: params.id, kind: 'class' })
      .preload('trainings')
      .orderBy('name')
    return classes.map(({ id, trainings }) => ({
      id,
      trainingIds: trainings.map((one) => one.id),
    }))
  }

  async setClass(ctx: HttpContext) {
    const { params, trainingIds } = await ctx.request.validateUsing(classTrainingsValidator)
    await changeStructure(
      ctx,
      async (trx) => {
        await new GroupManager(ctx.signedIn.rights, trx).chooseTrainings(params.id, trainingIds)
        return { id: params.id }
      },
      ReferenceNotFound,
      { action: 'class.manage', kind: 'group', id: params.id }
    )
    return null
  }
}
