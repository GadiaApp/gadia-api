import { EquipmentSchema } from '#database/schema'

/**
 * Something that moves from a room to another, such as a trolley of laptops
 */
export default class Equipment extends EquipmentSchema {
  static table = 'equipment'
}
