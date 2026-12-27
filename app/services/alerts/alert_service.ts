import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { AlertNotFound, AlertRunning, AlertWithoutDisplay } from '#exceptions/alert_exceptions'
import Alert from '#models/alert'
import AlertModel from '#models/alert_model'
import { addFirstModels, lockAlerts } from '#services/alerts/alert_models'
import { listTargets } from '#services/displays/display_manager'
import { describeName } from '#services/names'

interface Delivery {
  displayId: string
  shownAt: Date | null
}

/**
 * Starts an alert on the displays of its model, with its current texts. The
 * database accepts one at a time.
 */
export async function startAlert(
  modelId: string,
  personId: string,
  trx: TransactionClientContract
) {
  await lockAlerts(trx)
  const running = await Alert.query({ client: trx }).whereNull('endedAt').first()
  if (running) throw new AlertRunning()
  await addFirstModels(trx)
  const model = await AlertModel.query({ client: trx })
    .where('id', modelId)
    .whereNot('kind', 'over')
    .preload('displays', (displays) => displays.whereNull('removedAt'))
    .first()
  if (!model) throw new AlertNotFound()
  if (model.displays.length === 0) throw new AlertWithoutDisplay()

  const over = await AlertModel.findByOrFail('kind', 'over', { client: trx })
  const { kind, name, heading, text, icon, color } = model
  const alert = await Alert.create(
    {
      ...{ kind, name, heading, text, icon, color },
      overHeading: over.heading,
      overText: over.text,
      overIcon: over.icon,
      overMinutes: over.minutes!,
      startedBy: personId,
      startedAt: DateTime.now(),
    },
    { client: trx }
  )
  await trx
    .table('alert_deliveries')
    .multiInsert(model.displays.map(({ id }) => ({ alert_id: alert.id, display_id: id })))
  return alert
}

export async function endAlert(id: string, personId: string, trx: TransactionClientContract) {
  await lockAlerts(trx)
  const alert = await Alert.query({ client: trx }).where({ id }).whereNull('endedAt').first()
  if (!alert) throw new AlertNotFound()
  return alert.merge({ endedAt: DateTime.now(), endedBy: personId }).save()
}

/**
 * Finds what a display shows of the alerts, or null: an alert that is not for this
 * display changes nothing of its answer. Its end shows for a few minutes, except
 * after an intrusion, or while another alert runs elsewhere. An intrusion is not
 * such an alert: what changes on a public display would tell of it.
 */
export async function readDisplayAlert(displayId: string, now = DateTime.now()) {
  const alert = await Alert.query()
    .whereRaw(
      `exists (select from alert_deliveries d where d.alert_id = alerts.id and d.display_id = ?)`,
      [displayId]
    )
    .orderByRaw('ended_at desc nulls first')
    .first()
  if (!alert) return null
  const { id, kind, endedAt } = alert
  if (!endedAt) {
    const { heading, text, icon, color } = alert
    return { id, state: 'running' as const, heading, text, icon, color, isDrill: kind === 'drill' }
  }
  if (kind === 'intrusion' || endedAt.plus({ minutes: alert.overMinutes }) <= now) return null
  const other = await Alert.query().whereNull('endedAt').whereNot('kind', 'intrusion').first()
  if (other) return null
  return {
    id,
    state: 'over' as const,
    heading: alert.overHeading,
    text: alert.overText,
    icon: alert.overIcon,
    color: 'green' as const,
    isDrill: false,
  }
}

/**
 * Notes that a display really shows an alert: reading it is not enough.
 */
export async function confirmShown(alertId: string, displayId: string) {
  await db
    .from('alert_deliveries')
    .where({ alert_id: alertId, display_id: displayId })
    .whereNull('shown_at')
    .update({ shown_at: DateTime.now().toJSDate() })
}

/**
 * The running alert, with the displays that show it and those that do not yet.
 */
async function readRunning(trx: TransactionClientContract) {
  const alert = await Alert.query({ client: trx }).whereNull('endedAt').preload('author').first()
  if (!alert) return null
  const deliveries: Delivery[] = await trx
    .from('alert_deliveries')
    .where('alert_id', alert.id)
    .select('display_id as displayId', 'shown_at as shownAt')
  const { id, kind, name, heading, text, icon, color, overHeading, overMinutes } = alert
  return {
    ...{ id, kind, name, heading, text, icon, color, overHeading, overMinutes },
    startedBy: describeName(alert.author),
    startedAt: alert.startedAt.toUTC().toISO()!,
    deliveries: deliveries.map(({ displayId, shownAt }) => ({
      displayId,
      shownAt: shownAt?.toISOString() ?? null,
    })),
  }
}

/**
 * The models, the displays that they can reach, and the running alert
 */
export async function readAlerts(trx: TransactionClientContract) {
  await addFirstModels(trx)
  const models = await AlertModel.query({ client: trx })
    .preload('displays', (displays) => displays.whereNull('removedAt'))
    .orderByRaw(
      `array_position(array['evacuate', 'shelter', 'intrusion', 'drill', 'custom', 'over'],
        kind::text)`
    )
    .orderBy('name')
  return {
    running: await readRunning(trx),
    displays: await listTargets(trx),
    models: models.map((one) => ({
      id: one.id,
      kind: one.kind,
      name: one.name,
      heading: one.heading,
      text: one.text,
      icon: one.icon,
      color: one.color,
      minutes: one.minutes,
      version: one.version,
      displayIds: one.displays.map(({ id }) => id),
    })),
  }
}
