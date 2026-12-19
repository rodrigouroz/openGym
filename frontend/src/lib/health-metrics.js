import { api } from './api.js'

export const HEALTH_CACHE_KEY = 'opengym.janus.health.v1'

const TIMEZONE = 'America/Argentina/Buenos_Aires'
const DAY_MS = 24 * 60 * 60 * 1000
export const HEALTH_STALE_MS = 36 * 60 * 60 * 1000
const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const isDay = day => typeof day === 'string' && dayPattern.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const list = value => Array.isArray(value) ? value : []
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function dayFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
}

export function civilDay(now = Date.now(), timezone = TIMEZONE) {
  const parts = dayFormatter(timezone ?? TIMEZONE).formatToParts(new Date(now))
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${year.padStart(4, '0')}-${month}-${day}`
}

export function shiftDay(day, amount) {
  return new Date(Date.parse(day) + amount * DAY_MS).toISOString().slice(0, 10)
}

export function daysBetween(from, to) {
  return (Date.parse(to) - Date.parse(from)) / DAY_MS
}

function validData(data) {
  if (data?.ok !== true || data.status !== 'ok' || !timestamp(data.generatedAt) ||
      typeof data.timezone !== 'string' || !Array.isArray(data.daily) ||
      !Array.isArray(data.body?.weight) || !Array.isArray(data.body?.bodyFat)) return false
  try { dayFormatter(data.timezone) } catch { return false }
  return data.daily.every(row => isDay(row?.d) &&
    (row.sleep == null || record(row.sleep)) &&
    (row.wellness == null || record(row.wellness)) &&
    (row.karate == null || (Array.isArray(row.karate) && row.karate.every(session => typeof session?.title === 'string'))))
}

let snapshot
let requested = false
let inFlight = null
let generation = 0
const listeners = new Set()

export function getHealthSnapshot() {
  if (snapshot) return snapshot
  let cached = null
  try {
    const saved = JSON.parse(localStorage.getItem(HEALTH_CACHE_KEY))
    if (timestamp(saved?.cachedAt) && validData(saved.data)) cached = saved
  } catch { /* Private browsing or a damaged cache must not block health. */ }
  snapshot = {
    data: cached?.data ?? null,
    cachedAt: cached?.cachedAt ?? null,
    status: 'loading',
    refreshing: false,
  }
  return snapshot
}

export function subscribeHealth(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(next) {
  snapshot = next
  listeners.forEach(listener => listener())
}

export function resetHealthMetrics({ denied = false } = {}) {
  generation++
  requested = denied
  inFlight = null
  if (!denied) {
    try { localStorage.removeItem(HEALTH_CACHE_KEY) } catch { /* Still clear memory. */ }
  }
  publish({ data: null, cachedAt: null, status: denied ? 'denied' : 'loading', refreshing: false })
}

async function refreshHealth(current) {
  const previous = getHealthSnapshot()
  try {
    const data = await api('/api/health-metrics?days=90', { cache: 'no-store' })
    if (current !== generation) return previous
    if (!validData(data)) return { ...previous, status: 'unavailable', refreshing: false }
    const cachedAt = new Date().toISOString()
    try { localStorage.setItem(HEALTH_CACHE_KEY, JSON.stringify({ data, cachedAt })) } catch { /* Keep the in-memory result. */ }
    return { data, cachedAt, status: 'ready', refreshing: false }
  } catch (error) {
    if (current !== generation) return previous
    if (error?.status === 401 || error?.status === 403) {
      try { localStorage.removeItem(HEALTH_CACHE_KEY) } catch { /* Still suppress the in-memory result. */ }
      return { data: null, cachedAt: null, status: 'denied', refreshing: false }
    }
    return { ...previous, status: 'unavailable', refreshing: false }
  }
}

export function loadHealthMetrics({ force = false } = {}) {
  if (inFlight) return inFlight
  const previous = getHealthSnapshot()
  if (requested && !force) return Promise.resolve(previous)
  requested = true
  const current = generation
  inFlight = Promise.resolve().then(() => current === generation ? refreshHealth(current) : previous).then(next => {
    if (current !== generation) return getHealthSnapshot()
    inFlight = null
    publish(next)
    return next
  })
  publish({ ...previous, refreshing: true })
  return inFlight
}

export function convertJanusWeight(kg, unit) {
  return Number.isFinite(kg) ? (unit === 'lb' ? kg * 2.2046226218 : kg) : null
}

export function formatHealthWeight(value, locale) {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

function mergeComposition(janus, latest, janusKey, manual, manualKey, displayKey, convert) {
  const byDay = new Map()
  function add(row, key, source) {
    if (!isDay(row?.d)) return
    const { d } = row
    const raw = row[key]
    const value = typeof raw === 'string' ? Number(raw) : raw
    if (!Number.isFinite(value) || value <= 0 || (displayKey === 'pct' && value > 100)) return
    const t = Number.isFinite(row.t) ? row.t : timestamp(row.t) ? Date.parse(row.t) : null
    const previous = byDay.get(d)
    if (previous?.source === source && (previous.t ?? -Infinity) > (t ?? -Infinity)) return
    byDay.set(d, { d, t, [displayKey]: source === 'janus' && convert ? convert(value) : value, source })
  }

  add(latest, janusKey, 'janus')
  for (const row of list(janus)) add(row, janusKey, 'janus')
  for (const row of list(manual)) add(row, manualKey, 'manual')
  return [...byDay.values()].sort((a, b) => a.d.localeCompare(b.d))
}

export function mergedBodyweight(S, data) {
  return mergeComposition(data?.body?.weight, data?.body?.latestWeight, 'kg', S?.bodyweight, 'w', 'w',
    value => convertJanusWeight(value, S?.unit))
}

export function mergedBodyFat(S, data) {
  return mergeComposition(data?.body?.bodyFat, data?.body?.latestBodyFat, 'pct', S?.measurements, 'bodyFat', 'pct')
}

function partialFor(data, to, from) {
  const partial = data?.today
  return partial?.partial === true && isDay(partial.d) && partial.d <= to && (!from || partial.d >= from) ? partial.d : null
}

const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

export function healthPeriod(data, days, now = Date.now()) {
  const size = Number.isSafeInteger(days) ? Math.max(1, Math.min(180, days)) : 90
  const to = civilDay(now, data?.timezone)
  const from = shiftDay(to, 1 - size)
  const byDay = new Map(list(data?.daily).map(row => [row.d, row]))
  const daily = Array.from({ length: size }, (_, i) => {
    const d = shiftDay(from, i)
    return byDay.get(d) ?? { d }
  })
  const partialDay = partialFor(data, to, from)
  const completedStepsAverage = mean(daily.filter(row => row.d < to && row.d !== partialDay)
    .map(row => row.steps).filter(Number.isFinite))
  return { from, to, daily, partialDay, completedStepsAverage }
}

function latest(rows, key, isValid = Number.isFinite) {
  const row = rows.find(row => isValid(row[key]))
  return row ? { d: row.d, value: row[key] } : null
}

export function recoverySummary(data, now = Date.now()) {
  const today = civilDay(now, data?.timezone)
  const yesterday = shiftDay(today, -1)
  const rows = list(data?.daily).filter(row => row.d <= today).sort((a, b) => b.d.localeCompare(a.d))
  const sleep = latest(rows, 'sleep', value => Number.isFinite(value?.asleepMin))
  const low = data?.lowRecovery
  let sleepComparison = null
  if (sleep?.d === today) {
    const from = shiftDay(today, -14)
    const prior = rows.filter(row => row.d >= from && row.d < today)
    const lengths = prior.map(row => row.sleep?.asleepMin).filter(Number.isFinite)
    const average = lengths.length >= 7
    const reference = average ? mean(lengths) : prior.find(row => row.d === yesterday)?.sleep?.asleepMin
    if (Number.isFinite(reference)) {
      sleepComparison = { delta: sleep.value.asleepMin - reference, baseline: average ? 'average' : 'yesterday' }
    }
  }
  return {
    today, sleep,
    hrv: latest(rows, 'hrvMs'),
    rhr: latest(rows, 'rhrBpm'),
    steps: latest(rows, 'steps'),
    lowRecovery: low?.d === yesterday && Number.isFinite(low.lowRecoveryDays) && low.lowRecoveryDays >= 1 ? true : null,
    sleepComparison,
    partialDay: partialFor(data, today),
  }
}

export function metricFreshness(data, key, now = Date.now()) {
  const reading = data?.freshness?.[key]
  const received = key === 'features' ? reading?.computedAt : reading?.lastReceivedAt
  const day = key === 'features' ? reading?.lastDay : reading?.lastDataDay
  const lastReceivedAt = timestamp(received) ? received : null
  const lastDataDay = isDay(day) ? day : null
  const state = lastReceivedAt === null ? 'none' : now - Date.parse(lastReceivedAt) >= HEALTH_STALE_MS ? 'stale' : 'fresh'
  return { state, lastReceivedAt, lastDataDay }
}
