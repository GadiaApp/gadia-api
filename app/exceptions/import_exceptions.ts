import { Exception } from '@adonisjs/core/exceptions'

/**
 * Only one is read: the others would be lost without a word
 */
export class SeveralFiles extends Exception {
  static status = 422
  static code = 'E_SEVERAL_FILES'
  static message = 'Send one file at a time'
}

export class FileEmpty extends Exception {
  static status = 422
  static code = 'E_FILE_EMPTY'
  static message = 'This file has no line to import'
}

export class FileUnreadable extends Exception {
  static status = 422
  static code = 'E_FILE_UNREADABLE'
  static message = 'This file cannot be read'
}

export class FileTooLong extends Exception {
  static status = 422
  static code = 'E_FILE_TOO_LONG'
  static message = 'This file has too many lines or columns'
}

export class FileTooLarge extends Exception {
  static status = 422
  static code = 'E_FILE_SIZE'
  static message = 'This file is too large'
}

export class TooManyFiles extends Exception {
  static status = 422
  static code = 'E_TOO_MANY_FILES'
  static message = 'An import cannot hold more files'
}

export class ColumnUnknown extends Exception {
  static status = 422
  static code = 'E_COLUMN_UNKNOWN'
  static message = 'These columns are not those of the file'
}

export class ImportOpen extends Exception {
  static status = 409
  static code = 'E_IMPORT_OPEN'
  static message = 'Another import is not finished yet'
}

export class ImportClosed extends Exception {
  static status = 409
  static code = 'E_IMPORT_CLOSED'
  static message = 'This import can no longer change'
}

export class ImportBusy extends Exception {
  static status = 409
  static code = 'E_IMPORT_BUSY'
  static message = 'The files are being compared with the school'
}

export class FilesNotReady extends Exception {
  static status = 409
  static code = 'E_FILES_NOT_READY'
  static message = 'A file or one of its columns is missing'
}

export class PreviewOfColleague extends Exception {
  static status = 409
  static code = 'E_PREVIEW_OF_COLLEAGUE'
  static message = 'This preview was made for a colleague: compare the files again'
}

export class PreviewChanged extends Exception {
  static status = 409
  static code = 'E_PREVIEW_CHANGED'
  static message = 'The preview is no longer the one on the screen'
}

export class DoubtsLeft extends Exception {
  static status = 409
  static code = 'E_DOUBTS_LEFT'
  static message = 'Somebody still has to tell who some people are'
}

export class DecisionUnknown extends Exception {
  static status = 422
  static code = 'E_DECISION_UNKNOWN'
  static message = 'This answer is not one of the choices'
}

export class FileUnknown extends Exception {
  static status = 422
  static code = 'E_FILE_UNKNOWN'
  static message = 'This is not one of the expected files'
}

export class FileOfOtherSchool extends Exception {
  static status = 422
  static code = 'E_FILE_OTHER_SCHOOL'
  static message = 'This file belongs to another school'
}

export class FileOfOtherYear extends Exception {
  static status = 422
  static code = 'E_FILE_OTHER_YEAR'
  static message = 'This file belongs to another school year'
}

export class FileWithoutOrigin extends Exception {
  static status = 422
  static code = 'E_FILE_NO_ORIGIN'
  static message = 'This file does not tell its school or its year'
}

export class OtherSource extends Exception {
  static status = 409
  static code = 'E_IMPORT_SOURCE'
  static message = 'This import takes files of another kind'
}

export class SchoolToConfirm extends Exception {
  static status = 409
  static code = 'E_SCHOOL_TO_CONFIRM'
  static message = 'Somebody has to confirm the code of the school'
}
