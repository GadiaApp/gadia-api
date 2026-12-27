import type { PanelSettings } from '#contracts/displays'
import { DisplayPanelSchema } from '#database/schema'

/**
 * Part of a page. Its kind checks the settings when they are written, and again
 * when they are read.
 */
export default class DisplayPanel extends DisplayPanelSchema {
  declare settings: PanelSettings
}
