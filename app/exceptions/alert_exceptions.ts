import { Exception } from '@adonisjs/core/exceptions'

export class AlertRunning extends Exception {
  static status = 409
  static code = 'E_ALERT_RUNNING'
  static message = 'An alert is already running'
}

/**
 * A drill says that nothing is real
 */
export class DrillDuringAlert extends Exception {
  static status = 409
  static code = 'E_ALERT_DRILL_REFUSED'
  static message = 'A drill cannot take the place of a real alert'
}

export class AlertNotFound extends Exception {
  static status = 404
  static code = 'E_ALERT_NOT_FOUND'
  static message = 'This alert does not exist, or is over'
}

export class AlertWithoutDisplay extends Exception {
  static status = 422
  static code = 'E_ALERT_WITHOUT_DISPLAY'
  static message = 'Choose at least one display'
}

/**
 * The words, the icon and the colour of a drill, the green of the end, and the
 * models of the application
 */
export class AlertSettingFixed extends Exception {
  static status = 422
  static code = 'E_ALERT_SETTING_FIXED'
  static message = 'This setting cannot be changed'
}
