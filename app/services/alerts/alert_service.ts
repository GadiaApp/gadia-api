import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  AlertNotFound,
  AlertRunning,
  AlertWithoutDisplay,
  DrillDuringAlert,
} from '#exceptions/alert_exceptions'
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
 * The displays that show something of an alert or of those before it, and are still there
 */
async function listReached(firstId: string, trx: TransactionClientContract): Promise<string[]> {
  const rows = await trx
    .from('alert_deliveries')
    .join('alerts', 'alerts.id', 'alert_deliveries.alert_id')
    .join('displays', 'displays.id', 'alert_deliveries.display_id')
    .where('alerts.first_id', firstId)
    .whereNull('displays.removed_at')
    .distinct('display_id as id')
  return rows.map(({ id }) => id)
}

/**
 * Starts an alert on the displays of its model, with its current texts. The
 * database accepts one at a time.
 *
 * It can take the place of the running one, without an end in between: every display that
 * showed something then shows the new alert, or it would keep an order that is no longer
 * right. Only an intrusion stays on its own displays, and the others keep what they show.
 * When the alert to replace has just ended, the new one starts all the same.
 */
export async function startAlert(
  { modelId, replaces }: { modelId: string; replaces: string | null },
  personId: string,
  trx: TransactionClientContract
) {
  await lockAlerts(trx)
  const former = await Alert.query({ client: trx }).whereNull('endedAt').first()
  if (former && former.id !== replaces) throw new AlertRunning()
  await addFirstModels(trx)
  const model = await AlertModel.query({ client: trx })
    .where('id', modelId)
    .whereNot('kind', 'over')
    .preload('displays', (displays) => displays.whereNull('removedAt'))
    .first()
  if (!model) throw new AlertNotFound()
  if (model.displays.length === 0) throw new AlertWithoutDisplay()
  if (former && former.kind !== 'drill' && model.kind === 'drill') throw new DrillDuringAlert()

  const startedAt = DateTime.now()
  await former?.merge({ endedAt: startedAt, endedBy: personId }).save()
  const over = await AlertModel.findByOrFail('kind', 'over', { client: trx })
  const { kind, name, heading, text, icon, color } = model
  const id = randomUUID()
  const alert = await Alert.create(
    {
      id,
      firstId: former?.firstId ?? id,
      ...{ kind, name, heading, text, icon, color },
      overHeading: over.heading,
      overText: over.text,
      overIcon: over.icon,
      overMinutes: over.minutes!,
      startedBy: personId,
      startedAt,
    },
    { client: trx }
  )
  const reached = former && kind !== 'intrusion' ? await listReached(former.firstId, trx) : []
  const displayIds = new Set([...model.displays.map((one) => one.id), ...reached])
  await trx
    .table('alert_deliveries')
    .multiInsert([...displayIds].map((displayId) => ({ alert_id: id, display_id: displayId })))
  return { alert, former }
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
 *
 * A display that an intrusion left aside keeps its former alert until the last one ends.
 */
export async function readDisplayAlert(displayId: string, now = DateTime.now()) {
  const alert = await Alert.query()
    .whereRaw(
      `exists (select from alert_deliveries d where d.alert_id = alerts.id and d.display_id = ?)`,
      [displayId]
    )
    .orderBy('startedAt', 'desc')
    .first()
  if (!alert) return null
  const { id, kind } = alert
  const { endedAt } = await Alert.query()
    .where('firstId', alert.firstId)
    .orderBy('startedAt', 'desc')
    .firstOrFail()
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
 * The running alert, with the displays that show it and those that do not yet. "keepingIds" are
 * those that still show the alert before it.
 */
async function readRunning(trx: TransactionClientContract) {
  const alert = await Alert.query({ client: trx }).whereNull('endedAt').preload('author').first()
  if (!alert) return null
  const deliveries: Delivery[] = await trx
    .from('alert_deliveries')
    .where('alert_id', alert.id)
    .select('display_id as displayId', 'shown_at as shownAt')
  const reached = await listReached(alert.firstId, trx)
  const { id, kind, name, heading, text, icon, color, overHeading, overMinutes } = alert
  return {
    ...{ id, kind, name, heading, text, icon, color, overHeading, overMinutes },
    startedBy: describeName(alert.author),
    startedAt: alert.startedAt.toUTC().toISO()!,
    keepingIds: reached.filter((one) => deliveries.every(({ displayId }) => displayId !== one)),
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
