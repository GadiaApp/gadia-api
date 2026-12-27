import type { DateTime } from 'luxon'
import type { Academy } from '#contracts/academies'

/**
 * Latitude and longitude of the main town of each academy. The sun sets within a few
 * minutes in the whole of it.
 */
const PLACES: Record<Academy, [number, number]> = {
  'aix-marseille': [43.53, 5.45],
  'amiens': [49.89, 2.3],
  'besancon': [47.24, 6.02],
  'bordeaux': [44.84, -0.58],
  'clermont-ferrand': [45.78, 3.09],
  'corse': [41.92, 8.74],
  'creteil': [48.79, 2.46],
  'dijon': [47.32, 5.04],
  'grenoble': [45.19, 5.72],
  'guadeloupe': [16.27, -61.5],
  'guyane': [4.92, -52.31],
  'lille': [50.63, 3.06],
  'limoges': [45.83, 1.26],
  'lyon': [45.76, 4.84],
  'martinique': [14.61, -61.08],
  'mayotte': [-12.78, 45.23],
  'montpellier': [43.61, 3.88],
  'nancy-metz': [48.69, 6.18],
  'nancy-metz-moselle': [49.12, 6.18],
  'nantes': [47.22, -1.55],
  'nice': [43.7, 7.27],
  'normandie': [49.18, -0.37],
  'orleans-tours': [47.9, 1.91],
  'paris': [48.86, 2.35],
  'poitiers': [46.58, 0.34],
  'polynesie': [-17.54, -149.57],
  'reims': [49.26, 4.03],
  'rennes': [48.11, -1.68],
  'reunion': [-20.88, 55.45],
  'saint-pierre-et-miquelon': [46.78, -56.17],
  'strasbourg': [48.57, 7.75],
  'toulouse': [43.6, 1.44],
  'versailles': [48.8, 2.13],
}

const DAY_MS = 86_400_000
const YEAR_2000 = Date.UTC(2000, 0, 1, 12)

/**
 * The sun has set once its upper edge is under the horizon, seen through the air
 */
const HORIZON = -0.833

const sin = (degrees: number) => Math.sin((degrees * Math.PI) / 180)
const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180)
const degrees = (radians: number) => (radians * 180) / Math.PI

/**
 * Tells whether the sun is down in an academy. It follows the short formula of the
 * Astronomical Almanac, right to about a minute, and needs neither a time zone nor
 * the hours of the day.
 */
export function isNight(academy: Academy, now: DateTime): boolean {
  const [latitude, longitude] = PLACES[academy]
  const days = (now.toMillis() - YEAR_2000) / DAY_MS
  const anomaly = 357.529 + 0.98560028 * days
  const sunLongitude = 280.459 + 0.98564736 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly)
  const tilt = 23.439 - 0.00000036 * days
  const ascension = degrees(Math.atan2(cos(tilt) * sin(sunLongitude), cos(sunLongitude)))
  const declination = degrees(Math.asin(sin(tilt) * sin(sunLongitude)))
  const rotation = 280.46061837 + 360.98564736629 * days
  const hourAngle = rotation + longitude - ascension
  const height = degrees(
    Math.asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hourAngle))
  )
  return height < HORIZON
}
