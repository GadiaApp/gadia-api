/**
 * Columns to ask for, on top of those that the page already shows
 */
export interface ExtraColumns {
  contacts?: boolean
  guardians?: boolean
  nationalNumber?: boolean
}

/**
 * A list for a spreadsheet: the name of its file, and the text to put in it
 */
export interface ExportedList {
  fileName: string
  content: string
}
