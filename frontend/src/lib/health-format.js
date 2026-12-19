import { dateLocale, t } from './i18n.js'

const healthLocale = () => dateLocale() === 'es-ES' ? 'es-AR' : dateLocale()

export function healthNumber(value, decimals = 0) {
  return Number.isFinite(value) ? new Intl.NumberFormat(healthLocale(), {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always',
  }).format(value) : '–'
}

export function healthSigned(value, decimals = 0) {
  return new Intl.NumberFormat(healthLocale(), {
    signDisplay: 'exceptZero', minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(Number(value.toFixed(decimals)))
}

export function healthDate(day, weekday = false) {
  if (!day) return '–'
  const locale = healthLocale()
  const formatted = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', day: 'numeric', month: 'short', ...(weekday && { weekday: 'short' }),
  }).format(new Date(day + 'T00:00:00Z'))
  return locale === 'es-AR' ? formatted.replace(', ', ' ') : formatted
}

export function healthTime(timestamp, timezone) {
  if (!timestamp) return '–'
  const locale = healthLocale()
  return new Intl.DateTimeFormat(locale, {
    timeZone: timezone, hour: 'numeric', minute: '2-digit', ...(locale === 'es-AR' && { hourCycle: 'h23' }),
  }).format(new Date(timestamp))
}

export function healthDuration(minutes) {
  if (!Number.isFinite(minutes)) return '–'
  const rounded = Math.round(minutes)
  return t('{0} h {1}', healthNumber(Math.floor(rounded / 60)), String(rounded % 60).padStart(2, '0'))
}
