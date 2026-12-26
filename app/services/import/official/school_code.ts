import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { FileOfOtherSchool, SchoolToConfirm } from '#exceptions/import_exceptions'
import ImportFile from '#models/import_file'
import SchoolSettings from '#models/school_settings'
import { lockSchoolSettings } from '#services/school_identity'

async function findCode(importId: string, client: TransactionClientContract) {
  const { schoolCode } = await ImportFile.query({ client })
    .where({ importId })
    .select('schoolCode')
    .firstOrFail()
  return schoolCode!
}

/**
 * The first time, somebody has to repeat the code of the files: those of
 * another school would fill this one with strangers.
 */
export async function confirmSchool(
  importId: string,
  confirmed: string | undefined,
  client: TransactionClientContract
) {
  const code = await findCode(importId, client)
  const settings = await SchoolSettings.query({ client }).first()
  const known = settings?.officialCode
  if (known && known !== code) throw new FileOfOtherSchool()
  if (!known && confirmed?.trim().toUpperCase() !== code) throw new SchoolToConfirm()
}

/**
 * The next files must have the same code. Another import may have written its
 * own in the meantime.
 */
export async function rememberSchool(importId: string, client: TransactionClientContract) {
  const code = await findCode(importId, client)
  const settings = await lockSchoolSettings(client)
  if (settings.officialCode && settings.officialCode !== code) throw new FileOfOtherSchool()
  await settings.merge({ officialCode: code }).save()
}
