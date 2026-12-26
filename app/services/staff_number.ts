import encryption from '@adonisjs/core/services/encryption'
import type Person from '#models/person'

const purposeOf = (personId: string) => `staff-number:${personId}`

/**
 * Encrypts the number that the ministry gives to its staff (NUMEN): it opens
 * their professional services, and must stay secret. It only opens again for the
 * same person.
 */
export const sealStaffNumber = (personId: string, number: string) =>
  encryption.encrypt(number, { purpose: purposeOf(personId) })

/**
 * Null too when the key of the instance has changed
 */
export const openStaffNumber = ({ id, staffNumber }: Person) =>
  staffNumber ? encryption.decrypt<string>(staffNumber, purposeOf(id)) : null
