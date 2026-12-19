// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useHealthMetrics } from '../lib/useHealthMetrics.js'
import { weighInsSheet } from '../sheets.jsx'
import Home from './Home.jsx'

const nav = vi.hoisted(() => vi.fn())
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), weighInsSheet: vi.fn(),
}))
vi.mock('../lib/useHealthMetrics.js', () => ({ useHealthMetrics: vi.fn() }))

const cachedAt = '2026-12-18T17:05:00.000Z'
const NOW = Date.parse('2026-12-19T18:00:00.000Z')
const healthData = {
  timezone: 'America/Argentina/Buenos_Aires',
  today: { d: '2026-12-19', partial: true },
  daily: [
    { d: '2026-12-15', hrvMs: 25.7 },
    { d: '2026-12-18', sleep: { asleepMin: 410 } },
    { d: '2026-12-19', sleep: { asleepMin: 420 }, rhrBpm: 53, steps: 0 },
  ],
  lowRecovery: { d: '2026-12-18', lowRecoveryDays: 1 },
  freshness: {
    hrv: { lastReceivedAt: '2026-12-15T11:12:00Z', lastDataDay: '2026-12-15' },
    weight: { lastReceivedAt: '2026-12-15T11:12:00Z', lastDataDay: '2026-12-15' },
    bodyFat: { lastReceivedAt: '2026-12-19T11:12:00Z', lastDataDay: '2026-12-19' },
  },
  body: {
    weight: [{ d: '2026-12-13', kg: 72.25 }, { d: '2026-12-15', kg: 72.45 }],
    bodyFat: [{ d: '2026-12-19', pct: 18.82 }],
    weightTrend7dKg: 0.2,
  },
}

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  useHealthMetrics.mockReturnValue({ status: 'ready', data: null })
  nav.mockClear()
  weighInsSheet.mockClear()
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks() })

const mountWith = (showWeightCard, overrides = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, unit: 'kg', routines: [], workouts: [], bodyweight: [], measurements: [], dayPlan: {}, week: {}, active: null, showWeightCard, ...overrides },
    user: null,
  }))
  act(() => root.render(<Home />))
}
const weightCard = () => host.querySelector('section[aria-label="Weight & body fat"]')
const recoveryCard = () => host.querySelector('section[aria-label="Recovery today"]')
const action = (el, label) => [...el.querySelectorAll('button')].find(button => button.textContent === label)

describe('Home health cards', () => {
  it('shows the card for legacy profiles without the preference', () => {
    mountWith(undefined)
    expect(weightCard().querySelector('h2').textContent).toBe('Weight & body fat')
  })

  it('shows the card when enabled', () => {
    mountWith(true)
    expect(weightCard()).toBeTruthy()
  })

  it('hides only the Home card when disabled', () => {
    mountWith(false)
    expect(weightCard()).toBeNull()
    act(() => action(recoveryCard(), 'View Health').click())
    expect(nav).toHaveBeenCalledWith('/stats?tab=health')
  })

  it('keeps manual composition and opens weigh-in history, even with Janus access denied', () => {
    useHealthMetrics.mockReturnValue({ status: 'denied', data: null })
    mountWith(true, { bodyweight: [{ d: '2026-12-19', w: 72.4 }], measurements: [{ d: '2026-12-17', bodyFat: 18.8 }] })
    expect(host.querySelector('[role="status"]').textContent).toContain('Access to Janus health data was denied.')
    expect(weightCard().textContent).toContain('72.40 kg')
    expect(weightCard().textContent).toContain('18.8 %')
    expect(weightCard().textContent).toContain('Manual')
    expect(weightCard().textContent).not.toContain('Out of date')
    act(() => action(weightCard(), 'All weigh-ins').click())
    expect(weighInsSheet).toHaveBeenCalledOnce()
  })

  it('opens weigh-in history without any weight data', () => {
    mountWith(true)
    act(() => action(weightCard(), 'All weigh-ins').click())
    expect(weighInsSheet).toHaveBeenCalledOnce()
  })

  it('shows hundredths in the Janus weight trend and chart with one-decimal lifting weights', () => {
    const data = {
      ...healthData,
      body: { ...healthData.body, weightTrend7dKg: 0.23 },
      freshness: {
        ...healthData.freshness,
        weight: { ...healthData.freshness.weight, lastReceivedAt: '2026-12-19T11:12:00Z' },
      },
    }
    useHealthMetrics.mockReturnValue({ status: 'ready', data })
    mountWith(true, { wdec: 1 })

    expect(weightCard().textContent).toContain('7-day trend: +0.23 kg')
    const chart = weightCard().querySelector('svg[aria-label="Body weight over the last 30 days"]')
    expect([...chart.querySelectorAll('text')].map(text => text.textContent)).toEqual(expect.arrayContaining(['72.25', '72.45']))
  })

  it('shows actual reading dates, individual stale notices, and a cached timestamp', () => {
    const retry = vi.fn()
    useHealthMetrics.mockReturnValue({ status: 'unavailable', data: healthData, cachedAt, retry })
    mountWith(true)
    const recovery = recoveryCard()
    const stale = recovery.querySelectorAll('.health-warn')
    expect(stale).toHaveLength(1)
    expect(stale[0].closest('dd').querySelector('time').dateTime).toBe('2026-12-15')
    expect(recovery.textContent).toContain('0')
    expect(recovery.textContent).toContain('Partial')
    expect(recovery.textContent).toContain('Yesterday was marked as a low recovery day.')
    expect(recovery.textContent).toContain('+10 min compared with the previous night.')
    expect(weightCard().textContent).toContain('72.45 kg')
    expect(weightCard().textContent).toContain('18.8 %')
    expect(weightCard().querySelector('time').dateTime).toBe('2026-12-15')
    expect(weightCard().querySelectorAll('.health-warn')).toHaveLength(1)
    expect(host.querySelector('[role="status"]').textContent).toContain('Saved on 18 Dec at 14:05')
    act(() => action(host, 'Retry').click())
    expect(retry).toHaveBeenCalledOnce()
  })
})
