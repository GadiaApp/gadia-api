import env from '#start/env'
import { readWeatherKey } from '#services/weather/weather_settings'

/**
 * Without a key, the displays do not show the weather.
 */
export default {
  key: readWeatherKey(env.get('METEO_FRANCE_KEY')),
  url: 'https://public-api.meteofrance.fr/public/arome/1.0/wcs/MF-NWP-HIGHRES-AROME-001-FRANCE-WCS',
}
