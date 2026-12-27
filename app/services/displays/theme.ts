import type { DateTime } from 'luxon'
import type { Academy } from '#contracts/academies'
import type { ShownTheme, Theme } from '#contracts/displays'
import { isNight } from '#services/displays/sun'

export interface ThemeChoice {
  theme: Theme
  darkFromMinute: number | null
  darkUntilMinute: number | null
  academy: Academy | null
}

/**
 * Each way to choose only has its own settings.
 */
export function isThemeComplete({ theme, darkFromMinute, darkUntilMinute, academy }: ThemeChoice) {
  const hasHours = darkFromMinute !== null && darkUntilMinute !== null
  const hasNoHours = darkFromMinute === null && darkUntilMinute === null
  const isRight = theme === 'hours' ? hasHours : hasNoHours
  return (
    isRight &&
    (!hasHours || darkFromMinute !== darkUntilMinute) &&
    (theme === 'sun') === (academy !== null)
  )
}

/**
 * The colours of a display now. Its dark hours can go past midnight.
 */
export function themeNow(choice: ThemeChoice, now: DateTime, minute: number): ShownTheme {
  const { theme, darkFromMinute: from, darkUntilMinute: until, academy } = choice
  if (theme === 'light' || theme === 'dark') return theme
  if (theme === 'sun') return isNight(academy!, now) ? 'dark' : 'light'
  const isDark =
    from! < until! ? from! <= minute && minute < until! : minute >= from! || minute < until!
  return isDark ? 'dark' : 'light'
}
