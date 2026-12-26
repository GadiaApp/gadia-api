import { column, hasMany, hasOne, manyToMany } from '@adonisjs/lucid/orm'
import type { HasMany, HasOne, ManyToMany } from '@adonisjs/lucid/types/relations'
import Account from '#models/account'
import { dayColumn } from '#models/day_column'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import StaffRole from '#models/staff_role'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import UuidModel from '#models/uuid_model'

/**
 * Anyone known to the school. Their links tell what they are: a pupil, a
 * teacher, a guardian, a member of the staff, or several of them.
 */
export default class Person extends UuidModel {
  static table = 'people'

  @column()
  declare lastName: string

  @column()
  declare firstName: string

  @column()
  declare usageName: string | null

  /**
   * Only filled for pupils
   */
  @dayColumn()
  declare birthDate: string | null

  /**
   * INE, only filled for pupils
   */
  @column()
  declare nationalNumber: string | null

  /**
   * Only filled for pupils: an examination asks for it
   */
  @column()
  declare birthPlace: string | null

  /**
   * NUMEN, encrypted: see the service of staff numbers
   */
  @column({ serializeAs: null })
  declare staffNumber: string | null

  /**
   * Written by the school: it never gives access to the account
   */
  @column()
  declare contactEmail: string | null

  @column()
  declare phone: string | null

  @column()
  declare postalAddress: string | null

  @column()
  declare isContactConfidential: boolean

  @hasOne(() => Account)
  declare account: HasOne<typeof Account>

  @hasMany(() => Enrolment, { foreignKey: 'pupilId' })
  declare enrolments: HasMany<typeof Enrolment>

  @hasMany(() => Teaching, { foreignKey: 'teacherId' })
  declare teachings: HasMany<typeof Teaching>

  /**
   * What they can teach. It gives no access to any pupil.
   */
  @manyToMany(() => Subject, {
    pivotTable: 'subject_teachers',
    pivotForeignKey: 'teacher_id',
  })
  declare subjects: ManyToMany<typeof Subject>

  @hasMany(() => Guardianship, { foreignKey: 'pupilId' })
  declare guardians: HasMany<typeof Guardianship>

  @hasMany(() => Guardianship, { foreignKey: 'guardianId' })
  declare wards: HasMany<typeof Guardianship>

  @hasMany(() => StaffRole)
  declare staffRoles: HasMany<typeof StaffRole>
}
