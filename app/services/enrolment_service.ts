import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { InvalidLinkDates, LinkNotFound } from '#exceptions/people_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import { activeOn, dayBefore } from '#services/calendar'
import { plannedEndOf, writeWithinDeparture } from '#services/departure'
import { changeLinks } from '#services/link_transaction'

interface Target {
  pupilId: string
  groupId: string
}

/**
 * Writes which classes and groups a pupil belongs to. Days are such as
 * "2026-09-01", and both ends of a period are included.
 */
export default class EnrolmentService {
  /**
   * Without a last day, the enrolment ends with the school year.
   */
  async enrol(input: Target & { from: string; until?: string }, trx?: TransactionClientContract) {
    return changeLinks(input.pupilId, (client) => this.create(input, client), trx)
  }

  /**
   * Ends an enrolment, "on" being its last day.
   */
  async leave({ pupilId, groupId, on }: Target & { on: string }, trx?: TransactionClientContract) {
    await changeLinks(
      pupilId,
      async (client) => {
        const query = Enrolment.query({ client }).where({ pupilId, groupId })
        const current = await activeOn(query, on).first()
        if (!current) throw new LinkNotFound()
        await current.merge({ endsOn: on }).save()
      },
      trx
    )
  }

  /**
   * Moves a pupil to another class. The former one ends the day before, or
   * disappears when it would have started on the same day. A pupil who was
   * leaving keeps their last day. With "formerId", refuses when the pupil is no
   * longer in this class.
   */
  async changeClass(
    input: Target & { from: string; formerId?: string },
    trx?: TransactionClientContract
  ) {
    const { pupilId, groupId, from, formerId } = input
    return changeLinks(
      pupilId,
      async (client) => {
        const target = await Group.query({ client }).where({ id: groupId, kind: 'class' }).first()
        if (!target) throw new LinkNotFound()

        const query = Enrolment.query({ client }).where({ pupilId, kind: 'class' })
        const current = await activeOn(query, from).first()
        if (formerId && current?.groupId !== formerId) throw new ChangedMeanwhile()
        if (current?.groupId === groupId) return current
        const until = current ? await plannedEndOf(current, client) : undefined

        if (current?.startsOn === from) await current.delete()
        else await current?.merge({ endsOn: dayBefore(from) }).save()
        return this.create({ ...input, until }, client)
      },
      trx
    )
  }

  /**
   * Goes on with an enrolment that stops the day before: a change that is undone
   * leaves no trace.
   */
  private async create(
    { pupilId, groupId, from, until }: Target & { from: string; until?: string },
    client: TransactionClientContract
  ) {
    const group = await Group.query({ client }).where('id', groupId).preload('schoolYear').first()
    if (!group) throw new LinkNotFound()

    const { startsOn, endsOn } = group.schoolYear
    const planned = until ?? endsOn
    if (from < startsOn || planned > endsOn || planned < from) throw new InvalidLinkDates()
    const { kind } = group
    const period = { pupilId, from, planned, yearEndsOn: endsOn }
    return writeWithinDeparture(period, client, async (last) => {
      const former = await Enrolment.query({ client })
        .where({ pupilId, groupId, endsOn: dayBefore(from) })
        .first()
      if (former) return former.merge({ endsOn: last }).save()
      const link = { pupilId, groupId, kind, startsOn: from, endsOn: last }
      return Enrolment.create(link, { client })
    })
  }
}
