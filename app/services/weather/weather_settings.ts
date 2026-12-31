const KEY = /^[A-Za-z0-9._=+/-]{30,5000}$/

/**
 * Reads the key of Météo-France, that a server may not have. The error never contains it.
 */
export function readWeatherKey(key?: string): string | null {
  if (!key) return null
  if (!KEY.test(key)) throw new Error('"METEO_FRANCE_KEY" is not a key of Météo-France')
  return key
}
