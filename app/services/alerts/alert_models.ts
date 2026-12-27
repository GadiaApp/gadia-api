import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { FIRST_ALERTS, type AlertTexts } from '#contracts/alerts'
import {
  AlertNotFound,
  AlertRunning,
  AlertSettingFixed,
  AlertWithoutDisplay,
} from '#exceptions/alert_exceptions'
import { DisplayNotFound } from '#exceptions/display_exceptions'
import { ChangedMeanwhile } from '#exceptions/structure_exceptions'
import Alert from '#models/alert'
import AlertModel from '#models/alert_model'
import Display from '#models/display'

export interface AlertValues extends AlertTexts {
  displayIds: string[]
}

const TEXTS = ['name', 'heading', 'text', 'icon', 'color', 'minutes'] as const

/**
 * What cannot change: a drill keeps its words, its icon and its colour, and the
 * end of an alert is always green.
 */
const FIXED = {
  drill: ['name', 'text', 'icon', 'color', 'minutes'],
  over: ['name', 'color'],
  custom: ['minutes'],
} as const

/**
 * Starting an alert, ending it and changing its texts follow each other.
 */
export const lockAlerts = (trx: TransactionClientContract) =>
  trx.rawQuery('lock table alerts in share row exclusive mode')

/**
 * Creates the first models of the school when they are missing.
 */
export async function addFirstModels(trx: TransactionClientContract) {
  const now = new Date()
  for (const { kind, name, heading, text, icon, color, minutes } of FIRST_ALERTS) {
    await trx.rawQuery(
      `insert into alert_models (id, created_at, updated_at, kind, name, heading, text, icon,
          color, minutes) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict (kind) where kind <> 'custom' do nothing`,
      [randomUUID(), now, now, kind, name, heading, text, icon, color, minutes] as any
    )
  }
}

const describe = (values: AlertTexts, displays: { name: string }[]) =>
  JSON.stringify({
    ...Object.fromEntries(TEXTS.map((key) => [key, values[key]])),
    displays: displays.map(({ name }) => name).toSorted(),
  })

/**
 * Settings of the alerts. Nothing changes while one is running.
 */
export default class AlertModels {
  constructor(private trx: TransactionClientContract) {}

  async create(values: AlertValues) {
    await this.close()
    if (values.minutes !== null) throw new AlertSettingFixed()
    const { displayIds, ...texts } = values
    this.checkColor('custom', texts)
    const displays = await this.findDisplays(displayIds)
    const model = await AlertModel.create({ ...texts, kind: 'custom' }, { client: this.trx })
    await model.related('displays').attach(displayIds, this.trx)
    return { model, detail: `null → ${describe(texts, displays)}` }
  }

  async change(id: string, version: number, { displayIds, ...texts }: AlertValues) {
    await this.close()
    const model = await this.open(id)
    if (model.version !== version) throw new ChangedMeanwhile()
    const fixed: readonly (keyof AlertTexts)[] = (FIXED as any)[model.kind] ?? FIXED.custom
    if (fixed.some((key) => model[key] !== texts[key])) throw new AlertSettingFixed()
    this.checkColor(model.kind, texts)
    if (model.kind === 'over' && (displayIds.length > 0 || texts.minutes === null))
      throw new AlertSettingFixed()

    const former = describe(model, model.displays)
    const displays = model.kind === 'over' ? [] : await this.findDisplays(displayIds)
    await model.merge({ ...texts, version: version + 1 }).save()
    await model.related('displays').sync(displayIds, true, this.trx)
    return { model, detail: `${former} → ${describe(texts, displays)}` }
  }

  async remove(id: string) {
    await this.close()
    const model = await this.open(id)
    if (model.kind !== 'custom') throw new AlertSettingFixed()
    const former = describe(model, model.displays)
    await model.delete()
    return { model, detail: `${former} → null` }
  }

  private async close() {
    await lockAlerts(this.trx)
    const running = await Alert.query({ client: this.trx }).whereNull('endedAt').first()
    if (running) throw new AlertRunning()
  }

  private async open(id: string) {
    const model = await AlertModel.query({ client: this.trx })
      .where({ id })
      .preload('displays', (displays) => displays.whereNull('removedAt'))
      .first()
    if (!model) throw new AlertNotFound()
    return model
  }

  private checkColor(kind: string, { color, icon }: AlertTexts) {
    const isOver = kind === 'over'
    if (isOver !== (color === 'green') || (!isOver && icon === 'check-circle'))
      throw new AlertSettingFixed()
  }

  private async findDisplays(ids: string[]) {
    if (ids.length === 0) throw new AlertWithoutDisplay()
    const displays = await Display.query({ client: this.trx })
      .whereIn('id', ids)
      .whereNull('removedAt')
    if (displays.length < ids.length) throw new DisplayNotFound()
    return displays
  }
}
