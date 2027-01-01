import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { ImageKindRefused, LogoNotFound } from '#exceptions/school_exceptions'
import SchoolSettings from '#models/school_settings'
import FileService from '#services/file_service'
import { imageTypeOf } from '#services/image_kind'
import SecurityLog from '#services/security_log'

/**
 * Creates the only row of settings when it is missing, and locks it.
 */
export async function lockSchoolSettings(client: TransactionClientContract) {
  const now = new Date()
  await client.rawQuery(
    `insert into school_settings (id, created_at, updated_at) values (?, ?, ?)
     on conflict (is_only) do nothing`,
    [randomUUID(), now, now] as any
  )
  return SchoolSettings.query({ client }).forUpdate().firstOrFail()
}

interface SchoolChange {
  name: string

  /**
   * How families reach the office, for a new code
   */
  contactPhone?: string | null
  contactHours?: string | null
}

/**
 * Name and logo of the school, and how to reach it
 */
export default class SchoolIdentity {
  constructor(private files = new FileService()) {}

  async read() {
    const settings = await SchoolSettings.first()
    return {
      name: settings?.name ?? null,
      logoId: settings?.logoId ?? null,
      contact: {
        phone: settings?.contactPhone ?? null,
        hours: settings?.contactHours ?? null,
      },
    }
  }

  /**
   * The logo for what the school prints, when it has one
   */
  async openOwnLogo() {
    const { logoId } = await this.read()
    return logoId ? this.openLogo(logoId) : null
  }

  /**
   * Opens the logo in use. Any other file answers as an invented one: this
   * route is open to everybody.
   */
  async openLogo(id: string) {
    const settings = await SchoolSettings.query().preload('logo').first()
    if (!settings?.logo || settings.logoId !== id) throw new LogoNotFound()
    return { type: settings.logo.contentType, content: await this.files.read(id) }
  }

  /**
   * A field that is not given stays as it is.
   */
  async describe(values: SchoolChange, author: Author, trx: TransactionClientContract) {
    const settings = await this.lock(trx)
    await settings.merge(values).save()
    await this.log('name', author, trx)
  }

  /**
   * Without any content, removes the logo.
   */
  async changeLogo(content: Buffer | null, author: Author, trx: TransactionClientContract) {
    const contentType = content && imageTypeOf(content)
    if (content && !contentType) throw new ImageKindRefused()

    const settings = await this.lock(trx)
    const former = settings.logoId
    const file =
      content && contentType
        ? await this.files.store(content, { name: 'logo', contentType }, trx)
        : null
    await settings.merge({ logoId: file?.id ?? null }).save()
    if (former) await this.files.remove(former, trx)
    await this.log('logo', author, trx)
  }

  /**
   * Two changes at the same time wait for each other: the former logo would
   * otherwise be kept for ever.
   */
  private async lock(client: TransactionClientContract) {
    return lockSchoolSettings(client)
  }

  private log(detail: 'name' | 'logo', author: Author, trx: TransactionClientContract) {
    const entry = { kind: 'school_changed' as const, personId: null, detail, ...author }
    return new SecurityLog().record(entry, trx)
  }
}
