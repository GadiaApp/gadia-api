import type { Slot } from '#services/day_grid'
import type {
  Actor,
  BoardData,
  BoardLesson,
  Placement,
  Rules,
  WeekBits,
} from '#services/week_board/types'

const STARTS = [480, 540, 610, 670, 810, 870]

/**
 * Six slots of 55 minutes from Monday to Friday, with lunch after the fourth one
 */
export const BOARD_SLOTS: Slot[] = [1, 2, 3, 4, 5].flatMap((weekday) =>
  STARTS.map((startMinute) => ({
    weekday,
    startMinute,
    endMinute: startMinute + 55,
    countedMinutes: 60,
    hasBreakAfter: startMinute === 670,
  }))
)

export const NO_RULES: Rules = {
  unavailabilities: [],
  limits: [],
  subjectLimits: [],
  gaps: [],
  lunch: null,
  protectsRecess: false,
  travels: [],
}

/**
 * A place that takes one slot, counted from zero in the day, or more
 */
export function placeAt(
  weekday: number,
  slot: number,
  weeks: WeekBits = 3,
  slotCount = 1
): Placement {
  const startMinute = STARTS[slot]
  return { weekday, startMinute, endMinute: STARTS[slot + slotCount - 1] + 55, weeks }
}

export function boardLesson(
  id: string,
  placement: Placement | null = null,
  values: Partial<BoardLesson> = {}
): BoardLesson {
  const { slotCount = 1 } = values
  return {
    id,
    subjectId: 'maths',
    slotCount,
    countedMinutes: slotCount * 60,
    roomTypeId: null,
    canCrossRecess: false,
    needsRoom: false,
    roomIds: [],
    goneTeacherIds: [],
    isLocked: false,
    canChooseWeek: false,
    weeks: placement?.weeks ?? 3,
    placement,
    ...values,
  }
}

export const teacher = (id: string, ...lessonIds: string[]): Actor => ({
  kind: 'teacher',
  ids: [id],
  lessonIds,
})

export const pupils = (ids: string[], ...lessonIds: string[]): Actor => ({
  kind: 'pupils',
  ids,
  lessonIds,
})

export function boardData(
  values: Partial<Omit<BoardData, 'rules'>> & { rules?: Partial<Rules> }
): BoardData {
  const { rules, ...rest } = values
  return {
    slots: BOARD_SLOTS,
    lessons: [],
    actors: [],
    rooms: [],
    links: [],
    ...rest,
    rules: { ...NO_RULES, ...rules },
  }
}
