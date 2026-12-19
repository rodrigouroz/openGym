import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api.js'
import {
  HEALTH_CACHE_KEY, civilDay, convertJanusWeight, daysBetween, formatHealthWeight,
  healthPeriod, mergedBodyFat, mergedBodyweight, metricFreshness, recoverySummary, shiftDay,
} from './health-metrics.js'

vi.mock('./api.js', () => ({ api: vi.fn() }))

const date = '2026-12-19'
const received = '2026-12-19T17:05:00.000Z'
const now = Date.parse(received)

function response(fields = {}) {
  return {
    ok: true, status: 'ok', timezone: 'America/Argentina/Buenos_Aires', generatedAt: received,
    body: { weight: [], bodyFat: [], latestWeight: null, latestBodyFat: null },
    daily: [], today: { d: date, partial: true }, freshness: {},
    ...fields,
  }
}

describe('Janus cache and shared download', () => {
  let health, storage
  const cachedAt = '2026-12-19T16:00:00.000Z'
  const reading = response({ daily: [{ d: date, steps: 654 }] })
  const save = () => storage.set(HEALTH_CACHE_KEY, JSON.stringify({ cachedAt, data: reading }))

  beforeEach(async () => {
    vi.resetModules()
    api.mockReset()
    storage = new Map()
    vi.stubGlobal('localStorage', {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    })
    health = await import('./health-metrics.js')
  })

  afterEach(() => vi.unstubAllGlobals())

  it('hydrates the cache immediately and makes one shared request, even across remounts', async () => {
    save()
    const snapshots = []
    const unsubscribe = health.subscribeHealth(() => snapshots.push(health.getHealthSnapshot()))
    expect(health.getHealthSnapshot()).toEqual({ data: reading, cachedAt, status: 'loading', refreshing: false })
    const fresh = response({ daily: [{ d: date, steps: 987 }] })
    api.mockResolvedValue(fresh)
    const pending = health.loadHealthMetrics()
    expect(health.loadHealthMetrics()).toBe(pending)
    expect(health.loadHealthMetrics({ force: true })).toBe(pending)
    expect(health.getHealthSnapshot()).toMatchObject({ data: reading, refreshing: true })
    await pending
    unsubscribe()
    await health.loadHealthMetrics()
    expect(api).toHaveBeenCalledExactlyOnceWith('/api/health-metrics?days=90', { cache: 'no-store' })
    expect(snapshots.map(snapshot => snapshot.refreshing)).toEqual([true, false])
    expect(health.getHealthSnapshot()).toMatchObject({ data: fresh, status: 'ready' })
    expect(JSON.parse(storage.get(HEALTH_CACHE_KEY))).toEqual({
      data: fresh, cachedAt: health.getHealthSnapshot().cachedAt,
    })
  })

  it.each([false, true])('reports offline failures with cached data available: %s', async hasCache => {
    if (hasCache) save()
    api.mockRejectedValueOnce(new Error('offline'))
    await health.loadHealthMetrics()
    expect(health.getHealthSnapshot()).toEqual({
      data: hasCache ? reading : null, cachedAt: hasCache ? cachedAt : null,
      status: 'unavailable', refreshing: false,
    })
    expect(storage.has(HEALTH_CACHE_KEY)).toBe(hasCache)
  })

  it('preserves the cache on an unavailable response or timeout and replaces it after successful empty retry', async () => {
    save()
    api.mockResolvedValueOnce({ ok: false, status: 'unavailable', generatedAt: received })
      .mockRejectedValueOnce(Object.assign(new Error('timed out'), { code: 'timeout' }))
      .mockResolvedValueOnce(response())
    await health.loadHealthMetrics()
    expect(health.getHealthSnapshot()).toMatchObject({ data: reading, cachedAt, status: 'unavailable' })
    await health.loadHealthMetrics({ force: true })
    expect(health.getHealthSnapshot()).toMatchObject({ data: reading, cachedAt, status: 'unavailable' })
    await health.loadHealthMetrics({ force: true })
    expect(health.getHealthSnapshot()).toMatchObject({ data: response(), status: 'ready' })
    expect(JSON.parse(storage.get(HEALTH_CACHE_KEY)).data).toEqual(response())
  })

  it.each([401, 403])('suppresses the cache after explicit access denial (%d)', async status => {
    save()
    api.mockRejectedValueOnce(Object.assign(new Error('denied'), { status }))
    await health.loadHealthMetrics()
    expect(health.getHealthSnapshot()).toEqual({ data: null, cachedAt: null, status: 'denied', refreshing: false })
    expect(storage.has(HEALTH_CACHE_KEY)).toBe(false)
  })

  it('clears the health cache on a profile change and discards an earlier in-flight response', async () => {
    save()
    let finish
    api.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(response())
    const oldRequest = health.loadHealthMetrics()
    await Promise.resolve()
    health.resetHealthMetrics()
    expect(health.getHealthSnapshot().data).toBeNull()
    expect(storage.has(HEALTH_CACHE_KEY)).toBe(false)
    await health.loadHealthMetrics()
    finish(reading)
    await oldRequest
    expect(health.getHealthSnapshot()).toMatchObject({ data: response(), status: 'ready' })
    expect(JSON.parse(storage.get(HEALTH_CACHE_KEY)).data).toEqual(response())
  })

  it('rejects damaged storage and malformed successful responses', async () => {
    storage.set(HEALTH_CACHE_KEY, '{broken')
    expect(health.getHealthSnapshot().data).toBeNull()
    api.mockResolvedValue(response({ daily: [{ d: '2026-02-31' }] }))
    await health.loadHealthMetrics()
    expect(health.getHealthSnapshot()).toMatchObject({ data: null, status: 'unavailable' })
    expect(storage.get(HEALTH_CACHE_KEY)).toBe('{broken')
  })

  it('keeps a successful response usable if storage denies the write', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    api.mockResolvedValue(reading)
    await health.loadHealthMetrics()
    expect(health.getHealthSnapshot()).toMatchObject({ data: reading, status: 'ready' })
    expect(storage.has(HEALTH_CACHE_KEY)).toBe(false)
  })

  it('writes only the Janus cache and leaves the profile available for backup and sync unchanged', async () => {
    const profile = { bodyweight: [{ d: '2026-12-18', w: 76 }], measurements: [] }
    const profileBeforeHealth = JSON.stringify(profile)
    storage.set('gym_state_v1', profileBeforeHealth)
    const data = response({ body: { weight: [{ d: date, kg: 72.45 }], bodyFat: [] } })
    api.mockResolvedValue(data)
    await health.loadHealthMetrics()
    expect(mergedBodyweight(profile, health.getHealthSnapshot().data)).toHaveLength(2)
    expect(JSON.stringify(profile)).toBe(profileBeforeHealth)
    expect(storage.get('gym_state_v1')).toBe(profileBeforeHealth)
    expect([...storage.keys()]).toEqual(['gym_state_v1', HEALTH_CACHE_KEY])
    expect(api).toHaveBeenCalledExactlyOnceWith('/api/health-metrics?days=90', { cache: 'no-store' })
  })
})

describe('display-only body composition', () => {
  it('merges unsorted observations, prefers the latest timestamp and applies manual overrides per metric', () => {
    const profile = {
      unit: 'lb',
      bodyweight: [{ d: '2026-12-17', w: 154, t: 1 }, { d: '2026-12-18', w: null }],
      measurements: [{ d: '2026-12-18', bodyFat: 19, t: 2 }, { d: '2026-12-17', bodyFat: null }],
    }
    const data = response({ body: {
      latestWeight: { d: '2026-12-18', kg: 72.45 },
      weight: [{ d: '2026-12-18', kg: 72.45, t: 4 }, { d: '2026-12-17', kg: 70, t: 3 }, { d: '2026-12-18', kg: 72, t: 2 }],
      bodyFat: [{ d: '2026-12-18', pct: 20, t: 5 }, { d: '2026-12-17', pct: 21, t: 4 }, { d: '2026-12-17', pct: 22, t: 3 }],
    } })
    const before = structuredClone({ profile, data })
    const weights = mergedBodyweight(profile, data)
    expect(weights).toEqual([
      { d: '2026-12-17', w: 154, t: 1, source: 'manual' },
      { d: '2026-12-18', w: expect.closeTo(159.724909, 4), t: 4, source: 'janus' },
    ])
    expect(mergedBodyFat(profile, data)).toEqual([
      { d: '2026-12-17', pct: 21, t: 4, source: 'janus' },
      { d: '2026-12-18', pct: 19, t: 2, source: 'manual' },
    ])
    expect({ profile, data }).toEqual(before)
    expect(convertJanusWeight(72.45, 'kg')).toBe(72.45)
  })

  it('keeps latest Janus values on their actual dates even outside the requested series', () => {
    const d = '2026-03-02'
    const data = response({ body: { weight: [], bodyFat: [], latestWeight: { d, kg: 72.45 }, latestBodyFat: { d, pct: 18.8 } } })
    expect(mergedBodyweight({}, data)).toEqual([{ d, t: null, w: 72.45, source: 'janus' }])
    expect(mergedBodyFat({}, data)).toEqual([{ d, t: null, pct: 18.8, source: 'janus' }])
    expect(formatHealthWeight(72.45, 'es-AR')).toBe('72,45')
    expect(formatHealthWeight(72.45, 'en')).toBe('72.45')
    expect(formatHealthWeight(72, 'en')).toBe('72.00')
  })
})

describe('Janus civil dates and recovery', () => {
  it('uses Buenos Aires midnight and compares civil days across month and DST boundaries', () => {
    expect(civilDay('2026-12-19T02:59:59.999Z')).toBe('2026-12-18')
    expect(civilDay('2026-12-19T03:00:00.000Z')).toBe(date)
    expect(civilDay('2026-12-19T03:00:00.000Z', 'America/New_York')).toBe('2026-12-18')
    expect(shiftDay('2027-01-01', -1)).toBe('2026-12-31')
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2)
  })

  it('uses inclusive dense windows, preserves original fields and omits partial steps from completed-day averages', () => {
    const actual = { d: date, steps: 1200, wellness: { energy: 2 }, karate: [], sleep: { asleepMin: 450 } }
    const data = response({
      today: { d: date, partial: true, steps: 2000 },
      daily: [actual, { d: '2026-12-06', steps: 0 }, { d: '2026-12-05', steps: 5000 }, { d: '2026-12-20', steps: 6000 }],
    })
    const window = healthPeriod(data, 14, now)
    expect(window).toMatchObject({ from: '2026-12-06', to: date, partialDay: date, completedStepsAverage: 0 })
    expect(window.daily).toHaveLength(14)
    expect(window.daily[0]).toEqual({ d: '2026-12-06', steps: 0 })
    expect(window.daily[1].steps).toBeUndefined()
    expect(window.daily.at(-1)).toEqual(actual)
    expect(healthPeriod(data, 30, now).from).toBe('2026-11-20')
    expect(healthPeriod(data, 90, now).from).toBe('2026-09-21')
    const nextDay = now + 24 * 60 * 60 * 1000
    expect(healthPeriod(data, 30, nextDay)).toMatchObject({ partialDay: date, completedStepsAverage: 2500 })
  })

  it('preserves each metric’s real observation day and keeps unavailable fields null', () => {
    const sleep = { asleepMin: 440, remMin: 100 }
    const data = response({
      daily: [{ d: date, steps: 0, sleep: null }, { d: '2026-12-18', sleep, hrvMs: 23.2 }],
      lowRecovery: { d: '2026-12-18', lowRecoveryDays: 1, refersTo: 'previous_completed_day' },
    })
    expect(recoverySummary(data, now)).toEqual({
      today: date, sleep: { d: '2026-12-18', value: sleep }, hrv: { d: '2026-12-18', value: 23.2 },
      steps: { d: date, value: 0 }, rhr: null, lowRecovery: true, sleepComparison: null, partialDay: date,
    })
    expect(recoverySummary(data, now + 24 * 60 * 60 * 1000)).toMatchObject({
      today: '2026-12-20', steps: { d: date, value: 0 }, lowRecovery: null, partialDay: date,
    })
    expect(recoverySummary({ ...data, lowRecovery: { d: '2026-12-18', lowRecoveryDays: 0 } }, now).lowRecovery).toBeNull()
  })

  it('compares today’s sleep with at least seven valid nights in the prior fourteen, otherwise yesterday', () => {
    const past = ['18', '17', '16', '15', '11', '07', '05']
      .map((d, i) => ({ d: `2026-12-${d}`, sleep: { asleepMin: i === 0 ? 390 : 425 } }))
    const today = { d: date, sleep: { asleepMin: 460 } }
    const tooOld = { d: '2026-12-04', sleep: { asleepMin: 999 } }
    const data = response({ daily: [today, tooOld, ...past] })
    expect(recoverySummary(data, now).sleepComparison).toEqual({ delta: 40, baseline: 'average' })
    expect(recoverySummary({ ...data, daily: data.daily.slice(0, -1) }, now).sleepComparison)
      .toEqual({ delta: 70, baseline: 'yesterday' })
    expect(recoverySummary({ ...data, daily: [today, ...past.slice(2)] }, now).sleepComparison).toBeNull()
  })

  it('recalculates freshness at the exact 36-hour boundary per metric', () => {
    const data = response({ freshness: {
      sleep: { lastReceivedAt: received, lastDataDay: date, state: 'fresh' },
      hrv: { lastReceivedAt: null, lastDataDay: null, state: 'none' },
      features: { computedAt: received, lastDay: '2026-12-18' },
    } })
    const boundary = now + 36 * 60 * 60 * 1000
    expect(metricFreshness(data, 'sleep', boundary - 1)).toEqual({ state: 'fresh', lastReceivedAt: received, lastDataDay: date })
    expect(metricFreshness(data, 'sleep', boundary)).toEqual({ state: 'stale', lastReceivedAt: received, lastDataDay: date })
    expect(metricFreshness(data, 'features', boundary)).toEqual({ state: 'stale', lastReceivedAt: received, lastDataDay: '2026-12-18' })
    expect(metricFreshness(data, 'hrv', boundary)).toEqual({ state: 'none', lastReceivedAt: null, lastDataDay: null })
  })
})
