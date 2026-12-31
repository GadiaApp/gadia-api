import vine from '@vinejs/vine'
import { MOST_STATIONS } from '#services/transit/transit_settings'
import { ACADEMIES, type Academy } from '#contracts/academies'
import {
  DISPLAY_KINDS,
  LAYOUTS,
  MESSAGE_PLACES,
  MOST_PAGES,
  ORIENTATIONS,
  PAGE_MOMENTS,
  PAGE_SECONDS,
  THEMES,
} from '#contracts/displays'
import { PANEL_KINDS } from '#services/displays/panel_kinds'
import { day } from '#validators/day'
import { line, paragraph } from '#validators/people'

const id = () => vine.string().uuid().toLowerCase()
const params = () => vine.object({ id: id() })
const flag = () => vine.boolean({ strict: true })
const minute = () => vine.number().withoutDecimals().range([0, 1440])
const dayMinute = () => vine.number().withoutDecimals().range([0, 1439])

export const displayReadValidator = vine.create({
  known: vine.string().maxLength(64).optional(),
  alert: id().optional(),
})

export const newDisplayValidator = vine.create({
  code: vine.string().maxLength(20),
  name: line(100),
  place: line(100).nullable(),
  kind: vine.enum(DISPLAY_KINDS),
  roomId: id().nullable(),
})

/**
 * Every setting of every kind of panel. Each kind then checks its own ones.
 */
const settings = () =>
  vine.object({
    roomIds: vine.array(id()).distinct().maxLength(40).optional(),
    stationIds: vine.array(id()).distinct().maxLength(MOST_STATIONS).optional(),
    hours: vine.number().withoutDecimals().optional(),
    showsTeachers: flag().optional(),
    siteId: id().nullable().optional(),
    span: vine.enum(['today', 'week'] as const).optional(),
    imageId: id().optional(),
    alt: line(200).optional(),
    heading: line(100).nullable().optional(),
    text: paragraph(280).nullable().optional(),
    until: day().nullable().optional(),
  })

const pages = () =>
  vine
    .array(
      vine.object({
        id: id().optional(),
        layout: vine.enum(LAYOUTS),
        seconds: vine.enum(PAGE_SECONDS),
        moment: vine.enum(PAGE_MOMENTS),
        fromMinute: minute().nullable(),
        untilMinute: minute().nullable(),
        panels: vine
          .array(vine.object({ kind: vine.enum(PANEL_KINDS), settings: settings() }))
          .minLength(1)
          .maxLength(3),
      })
    )
    .distinct('id')
    .maxLength(MOST_PAGES)

const content = () => ({
  place: line(100).nullable(),
  roomId: id().nullable(),
  orientation: vine.enum(ORIENTATIONS),
  theme: vine.enum(THEMES),
  darkFromMinute: dayMinute().nullable(),
  darkUntilMinute: dayMinute().nullable(),
  academy: vine.enum(Object.keys(ACADEMIES) as Academy[]).nullable(),
  isStill: flag(),
  showsTeachers: flag(),
  onFromMinute: minute().nullable(),
  onUntilMinute: minute().nullable(),
  pages: pages(),
})

export const displayChangeValidator = vine.create({
  params: params(),
  version: vine.number().withoutDecimals().positive(),
  name: line(100),
  ...content(),
})

export const displayPreviewValidator = vine.create({ params: params(), ...content() })

/**
 * "auto" gives the displays back to their hours
 */
export const displayPowerValidator = vine.create({
  displayIds: vine.array(id()).distinct().minLength(1).maxLength(200),
  power: vine.enum(['on', 'off', 'auto'] as const),
})

/**
 * Days and minutes of the school. An urgent message starts at once, and has none.
 */
export const newMessageValidator = vine.create({
  title: line(100),
  text: paragraph(280),
  place: vine.enum(MESSAGE_PLACES),
  startsOn: day().nullable(),
  startMinute: minute().nullable(),
  endsOn: day().nullable(),
  endMinute: minute().nullable(),
  displayIds: vine.array(id()).distinct().maxLength(200),
})
