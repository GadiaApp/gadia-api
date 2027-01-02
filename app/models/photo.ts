import { PhotoSchema } from '#database/schema'

/**
 * The photo of a pupil or of somebody who works at the school. Nobody opens it by its address: the
 * answers that show it check the rights first.
 */
export default class Photo extends PhotoSchema {}
