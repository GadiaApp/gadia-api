import vine from '@vinejs/vine'
import { IMPORT_SOURCES } from '#models/import'
import { IMPORT_KINDS } from '#services/import/columns'
import { MAX_COLUMNS } from '#services/import/csv_reader'
import { ITEM_ACTIONS, ITEM_SUBJECTS } from '#services/import/plan_types'
import { ACCESSES } from '#services/import/values'

const id = () => vine.string().uuid().toLowerCase()
const fileParams = () => vine.object({ id: id(), fileId: id() })

export const newImportValidator = vine.create({
  yearId: id(),
  source: vine.enum(IMPORT_SOURCES).optional(),
})

export const importFileValidator = vine.create({ params: fileParams() })

export const importColumnsValidator = vine.create({
  params: fileParams(),
  kind: vine.enum(IMPORT_KINDS),
  columns: vine.array(vine.string().maxLength(50).nullable()).maxLength(MAX_COLUMNS),
})

export const importItemsValidator = vine.create({
  params: vine.object({ id: id() }),
  action: vine.enum(ITEM_ACTIONS).optional(),
  subject: vine.enum(ITEM_SUBJECTS).optional(),
  page: vine.number().withoutDecimals().range([1, 10_000]).optional(),
})

export const importDecisionsValidator = vine.create({
  params: vine.object({ id: id() }),
  decisions: vine
    .array(
      vine.object({
        key: vine.string().maxLength(300),
        choice: vine.string().maxLength(200).nullable(),
      })
    )
    .maxLength(1000)
    .optional(),
  acceptAccess: vine.enum(ACCESSES).optional(),
})

export const importApplicationValidator = vine.create({
  params: vine.object({ id: id() }),
  fingerprint: vine.string().fixedLength(64),
  schoolCode: vine.string().maxLength(8).optional(),
})

export const importTemplateValidator = vine.create({
  params: vine.object({ kind: vine.enum(IMPORT_KINDS) }),
})
