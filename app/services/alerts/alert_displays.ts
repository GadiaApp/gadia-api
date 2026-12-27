import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { AlertRunning } from '#exceptions/alert_exceptions'
import AlertModel from '#models/alert_model'
import { lockAlerts } from '#services/alerts/alert_models'

/**
 * Takes a display out of the alerts, unless it shows one now. Tells which alerts have no
 * display left: nobody could start them any more.
 */
export async function leaveAlerts(displayId: string, trx: TransactionClientContract) {
  await lockAlerts(trx)
  const running = await trx
    .from('alert_deliveries')
    .join('alerts', 'alerts.id', 'alert_deliveries.alert_id')
    .where('alert_deliveries.display_id', displayId)
    .whereRaw('alerts.first_id in (select first_id from alerts where ended_at is null)')
    .first()
  if (running) throw new AlertRunning()

  const models = await AlertModel.query({ client: trx })
    .whereHas('displays', (display) => display.where('displays.id', displayId))
    .preload('displays')
    .orderBy('name')
  await trx.from('alert_model_displays').where('display_id', displayId).delete()
  return {
    emptyAlerts: models.filter(({ displays }) => displays.length === 1).map(({ name }) => name),
  }
}
