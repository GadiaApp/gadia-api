interface Period {
  startsOn: string
  endsOn: string
}

interface DemoYear {
  id: string
  first: number
  last: number
}

type IdOf = (kind: string, key: string) => string

const SUBJECTS = [
  { name: 'Mathématiques', shortName: 'Maths' },
  { name: 'Français', shortName: 'Français' },
  { name: 'Histoire-géographie', shortName: 'Hist-géo' },
  { name: 'Anglais', shortName: 'Anglais' },
  { name: 'Espagnol', shortName: 'Espagnol' },
  { name: 'Physique-chimie', shortName: 'Phys-chimie' },
  { name: 'SVT', shortName: 'SVT' },
  { name: 'SES', shortName: 'SES' },
  { name: 'Philosophie', shortName: 'Philo' },
  { name: 'EPS', shortName: 'EPS' },
]
export const SUBJECT_NAMES = SUBJECTS.map(({ name }) => name)

const ROOMS = [
  { type: 'Salle de cours', prefix: 'A1', count: 12, capacity: 35 },
  { type: 'Salle de cours', prefix: 'B2', count: 10, capacity: 35 },
  { type: 'Laboratoire', prefix: 'C1', count: 5, capacity: 24 },
  { type: 'Informatique', prefix: 'C2', count: 2, capacity: 18 },
  { type: 'Gymnase', prefix: 'G', count: 1, capacity: null },
]

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * Days without lessons. They look like those of a real year, without being the
 * official ones.
 */
function listClosures(first: number, last: number): ({ name: string } & Period)[] {
  const day = (name: string, date: string) => ({ name, startsOn: date, endsOn: date })
  return [
    { name: 'Vacances de la Toussaint', startsOn: `${first}-10-17`, endsOn: `${first}-11-01` },
    day('11 novembre', `${first}-11-11`),
    { name: 'Vacances de Noël', startsOn: `${first}-12-19`, endsOn: `${last}-01-03` },
    { name: "Vacances d'hiver", startsOn: `${last}-02-13`, endsOn: `${last}-02-28` },
    { name: 'Vacances de printemps', startsOn: `${last}-04-10`, endsOn: `${last}-04-25` },
    day('1er mai', `${last}-05-01`),
    day('8 mai', `${last}-05-08`),
  ]
}

/**
 * The last level follows semesters, and the others follow terms.
 */
function listPlans(first: number, last: number, levelIds: string[]) {
  const [start, end] = [`${first}-09-01`, `${last}-07-03`]
  return [
    {
      name: 'Trimestres',
      levelIds: levelIds.slice(0, -1),
      terms: [
        { name: 'Trimestre 1', startsOn: start, endsOn: `${first}-11-30` },
        { name: 'Trimestre 2', startsOn: `${first}-12-01`, endsOn: `${last}-03-07` },
        { name: 'Trimestre 3', startsOn: `${last}-03-08`, endsOn: end },
      ],
    },
    {
      name: 'Semestres',
      levelIds: levelIds.slice(-1),
      terms: [
        { name: 'Semestre 1', startsOn: start, endsOn: `${last}-01-24` },
        { name: 'Semestre 2', startsOn: `${last}-01-25`, endsOn: end },
      ],
    },
  ]
}

/**
 * Describes the calendar, the subjects and the rooms of the fictional school.
 */
export function buildDemoStructure(year: DemoYear, levelIds: string[], idOf: IdOf) {
  const { id: schoolYearId, first, last } = year
  const plans = listPlans(first, last, levelIds).map((plan) => ({
    ...plan,
    id: idOf('term-plan', `${first}:${plan.name}`),
  }))
  const siteId = idOf('site', 'main')
  const typeNames = [...new Set(ROOMS.map(({ type }) => type))]
  const rooms = ROOMS.flatMap(({ type, prefix, count, capacity }) =>
    Array.from({ length: count }, (_, index) => {
      const name = count === 1 ? type : `${prefix}${pad(index + 1)}`
      return { id: idOf('room', name), name, capacity, type }
    })
  )

  return {
    termPlans: plans.map(({ id, name }) => ({ id, name, schoolYearId, version: 1 })),
    terms: plans.flatMap(({ id: termPlanId, terms }) =>
      terms.map((term) => ({ id: idOf('term', `${first}:${term.name}`), termPlanId, ...term }))
    ),
    termPlanLevels: plans.flatMap((plan) =>
      plan.levelIds.map((levelId) => ({ termPlanId: plan.id, schoolYearId, levelId }))
    ),
    closures: listClosures(first, last).map((closure) => ({
      id: idOf('closure', `${first}:${closure.name}`),
      schoolYearId,
      ...closure,
    })),
    sites: [{ id: siteId, name: 'Site principal', address: '1 rue des Exemples' }],
    roomTypes: typeNames.map((name) => ({ id: idOf('room-type', name), name })),
    rooms: rooms.map(({ id, name, capacity }) => ({ id, name, capacity, siteId, isActive: true })),
    roomTypeLinks: rooms.map(({ id, type }) => ({
      roomId: id,
      roomTypeId: idOf('room-type', type),
    })),
    subjects: SUBJECTS.map((subject, index) => ({
      id: idOf('subject', subject.name),
      ...subject,
      code: null,
      colour: index + 1,
      isActive: true,
    })),
  }
}

export type DemoStructure = ReturnType<typeof buildDemoStructure>
