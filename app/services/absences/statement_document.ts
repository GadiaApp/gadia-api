import type { HttpContext } from '@adonisjs/core/http'
import { StatementNotFound } from '#exceptions/attendance_exceptions'
import type AbsenceStatement from '#models/absence_statement'
import { extensionOf } from '#services/document_kind'
import FileService from '#services/file_service'

/**
 * Opens the document of a message, once the right to read it is checked. The headers have it
 * always saved, and never opened in the page: what a family sends can hold anything.
 */
export async function openDocument({ response }: HttpContext, statement: AbsenceStatement) {
  if (!statement.fileId) throw new StatementNotFound()
  await statement.load('file')
  const { contentType } = statement.file
  const content = await new FileService().read(statement.fileId)
  response.header('Content-Type', contentType)
  response.header(
    'Content-Disposition',
    `attachment; filename="justificatif.${extensionOf(contentType)}"`
  )
  response.header('Cache-Control', 'private, no-store')
  response.header('Content-Security-Policy', "default-src 'none'; sandbox")
  response.header('X-Content-Type-Options', 'nosniff')
  return content
}
