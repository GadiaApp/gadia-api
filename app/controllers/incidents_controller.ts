import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Action, Grant } from '#contracts/rights'
import { OwnFamily } from '#exceptions/management_exceptions'
import { IncidentNotFound } from '#exceptions/record_exceptions'
import Incident from '#models/incident'
import IncidentKind from '#models/incident_kind'
import { kinOf } from '#services/pupil_record/access'
import {
  describeIncident,
  findIncident,
  listIncidents,
} from '#services/pupil_record/incident_reader'
import Incidents, { explainIncident } from '#services/pupil_record/incidents'
import { readPublicationMinute } from '#services/pupil_record/publication'
import { lockSchoolSettings } from '#services/school_identity'
import { changeStructure, lockRow } from '#services/structure_change'
import { idValidator } from '#validators/id'
import {
  incidentHandlingValidator,
  incidentKindChangeValidator,
  incidentKindValidator,
  incidentListValidator,
  incidentValidator,
  publicationValidator,
} from '#validators/pupil_record'

const SETTING = { action: 'attendance.settings', kind: 'setting' } as const

/**
 * What happened between pupils, for those who report it and those who handle it
 */
export default class IncidentsController {
  /**
   * What a report can be about, and when the families read what follows
   */
  async settings({ showsNobody }: HttpContext) {
    showsNobody()
    const kinds = await IncidentKind.query().orderBy('position').orderBy('name')
    return {
      kinds: kinds.map(({ id, name, withdrawnAt }) => ({
        ...{ id, name },
        isWithdrawn: withdrawnAt !== null,
      })),
      publicationMinute: await readPublicationMinute(db.connection()),
    }
  }

  async configure(ctx: HttpContext) {
    const values = await ctx.request.validateUsing(publicationValidator)
    const write = async (trx: TransactionClientContract) => {
      const settings = await lockSchoolSettings(trx)
      await settings.merge(values).save()
      return { id: null }
    }
    await changeStructure(ctx, write, undefined, SETTING)
    return null
  }

  async createKind(ctx: HttpContext) {
    const { name } = await ctx.request.validateUsing(incidentKindValidator)
    const write = async (trx: TransactionClientContract) => {
      const last = await IncidentKind.query({ client: trx }).orderBy('position', 'desc').first()
      const position = last ? last.position + 1 : 0
      const { id } = await IncidentKind.create({ name, position }, { client: trx })
      return { id }
    }
    return changeStructure(ctx, write, undefined, SETTING)
  }

  /**
   * One that an incident has can only be withdrawn: nothing is ever deleted here
   */
  async changeKind(ctx: HttpContext) {
    const { params, name, isWithdrawn } = await ctx.request.validateUsing(
      incidentKindChangeValidator
    )
    const write = async (trx: TransactionClientContract) => {
      const row = await lockRow(IncidentKind, params.id, trx)
      if (isWithdrawn !== undefined)
        row.withdrawnAt = isWithdrawn ? (row.withdrawnAt ?? DateTime.now()) : null
      if (name) row.name = name
      await row.save()
      return { id: row.id }
    }
    await changeStructure(ctx, write, undefined, { ...SETTING, id: params.id })
    return null
  }

  async index({ request, signedIn, accessed }: HttpContext) {
    const { state = 'open' } = await request.validateUsing(incidentListValidator)
    const { content, grants } = await listIncidents(state, signedIn.rights, db.connection())
    accessed({ kind: 'list', id: null }, grants)
    return content
  }

  async show({ request, signedIn, accessed }: HttpContext) {
    const { params } = await request.validateUsing(idValidator)
    const target = { kind: 'incident', id: params.id } as const
    accessed({ ...target, id: null }, [])
    const client = db.connection()
    const row = await findIncident(params.id, signedIn.rights, client)
    if (!row) throw new IncidentNotFound()
    const ids = row.people.map(({ id }) => id)
    const grants = await explainIncident(ids, signedIn.rights, client)
    accessed(target, [])
    if (!grants) throw new IncidentNotFound()
    const kin = await kinOf(signedIn.rights, client)
    const relative = ids.find((id) => kin.has(id))
    if (relative) throw new OwnFamily(relative)
    accessed(target, grants)
    return describeIncident(row, client)
  }

  async report(ctx: HttpContext) {
    const said = await ctx.request.validateUsing(incidentValidator)
    return this.change(ctx, 'record.write', null, (incidents) => incidents.report(said))
  }

  async update(ctx: HttpContext) {
    const { params, ...values } = await ctx.request.validateUsing(incidentHandlingValidator)
    const known = await Incident.find(params.id)
    await this.change(ctx, 'record.handle', known?.id ?? null, (incidents) =>
      incidents.handle(params.id, values)
    )
    return null
  }

  private async change(
    ctx: HttpContext,
    action: Action,
    id: string | null,
    write: (incidents: Incidents) => Promise<{ id: string; grants: Grant[] }>
  ) {
    let used: Grant[] = []
    const { id: written } = await changeStructure(
      ctx,
      async (trx) => {
        const done = await write(new Incidents(ctx.signedIn.rights, trx))
        used = done.grants
        return { id: done.id }
      },
      undefined,
      { action, kind: 'incident', id: id ?? undefined, grants: () => used }
    )
    return { id: written }
  }
}
