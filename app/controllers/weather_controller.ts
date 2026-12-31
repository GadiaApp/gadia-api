import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { TownNotFound, WeatherMissing } from '#exceptions/weather_exceptions'
import SchoolSettings from '#models/school_settings'
import { readAuthor } from '#services/managed_change'
import { lockSchoolSettings } from '#services/school_identity'
import SecurityLog from '#services/security_log'
import { hasWeather } from '#services/weather/town_weather'
import { towns } from '#services/weather/towns'
import { townSearchValidator, weatherValidator } from '#validators/weather'

const SETTING = { kind: 'setting', id: null } as const

/**
 * Town whose weather the displays show. The key is a setting of the server: nobody sees it here.
 */
export default class WeatherController {
  async show({ showsNobody }: HttpContext) {
    showsNobody()
    const settings = await SchoolSettings.first()
    return { hasKey: hasWeather(), town: settings?.weatherTown ?? null }
  }

  async search({ request, showsNobody }: HttpContext) {
    const { search } = await request.validateUsing(townSearchValidator)
    showsNobody()
    const found = await towns.search(search)
    return { towns: found.map(({ code, name, department }) => ({ code, name, department })) }
  }

  async update(ctx: HttpContext) {
    const { townCode } = await ctx.request.validateUsing(weatherValidator)
    if (townCode && !hasWeather()) throw new WeatherMissing()
    const town = townCode ? await towns.find(townCode) : null
    if (townCode && !town) throw new TownNotFound()
    await db.transaction(async (trx) => {
      await ctx.changed(trx, SETTING, ctx.signedIn.rights.of('school.update'))
      const settings = await lockSchoolSettings(trx)
      await settings
        .merge({
          weatherTown: town?.name ?? null,
          weatherLatitude: town?.latitude ?? null,
          weatherLongitude: town?.longitude ?? null,
        })
        .save()
      const detail = `weather.town ${townCode ?? 'none'}`
      await new SecurityLog().record(
        { kind: 'setting_changed', personId: null, detail, ...readAuthor(ctx) },
        trx
      )
    })
    return null
  }
}
