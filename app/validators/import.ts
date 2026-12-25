import vine from '@vinejs/vine'
import { IMPORT_KINDS } from '#services/import/columns'
import { MAX_COLUMNS } from '#services/import/csv_reader'

const id = () => vine.string().uuid().toLowerCase()
const fileParams = () => vine.object({ id: id(), fileId: id() })

export const newImportValidator = vine.create({ yearId: id() })

export const importFileValidator = vine.create({ params: fileParams() })

export const importColumnsValidator = vine.create({
  params: fileParams(),
  kind: vine.enum(IMPORT_KINDS),
  columns: vine.array(vine.string().maxLength(50).nullable()).maxLength(MAX_COLUMNS),
})

export const importTemplateValidator = vine.create({
  params: vine.object({ kind: vine.enum(IMPORT_KINDS) }),
})
