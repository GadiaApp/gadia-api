import vine from '@vinejs/vine'
import { TownsUnavailable } from '#exceptions/weather_exceptions'
import { publicFetch } from '#services/public_fetch'

const ADDRESS = 'https://geo.api.gouv.fr/communes'
const FIELDS = 'nom,code,centre,codeDepartement'
const MOST_FOUND = '10'

export interface Town {
  code: string
  name: string
  department: string
  latitude: number
  longitude: number
}

const answerValidator = vine.create(
  vine.object({
    towns: vine.array(
      vine.object({
        nom: vine.string(),
        code: vine.string(),
        codeDepartement: vine.string(),
        centre: vine.object({ coordinates: vine.array(vine.number()).fixedLength(2) }),
      })
    ),
  })
)

export async function parseTowns(answer: unknown): Promise<Town[]> {
  const { towns } = await answerValidator.validate({ towns: answer })
  return towns.map(({ nom, code, codeDepartement, centre }) => {
    const [longitude, latitude] = centre.coordinates
    return { code, name: nom, department: codeDepartement, latitude, longitude }
  })
}

/**
 * Official list of the towns of France, with their position
 */
class Towns {
  search(name: string) {
    return this.read({ nom: name, boost: 'population', limit: MOST_FOUND })
  }

  async find(code: string) {
    const [town] = await this.read({ code })
    return town ?? null
  }

  async read(query: Record<string, string>): Promise<Town[]> {
    const url = new URL(ADDRESS)
    for (const [key, value] of Object.entries({ ...query, fields: FIELDS })) {
      url.searchParams.set(key, value)
    }
    try {
      const answer = await publicFetch(url)
      if (!answer.ok) throw new Error(`The server answered ${answer.status}`)
      return await parseTowns(await answer.json())
    } catch (error) {
      throw new TownsUnavailable(undefined, { cause: error })
    }
  }
}

export const towns = new Towns()
