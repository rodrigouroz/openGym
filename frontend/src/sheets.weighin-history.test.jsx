// @vitest-environment happy-dom
// Discord 'Weight': "click on the body weight log to see the weight history and weekly average".
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bwSheet, weighInsSheet } from './sheets.jsx'
import { useHealthMetrics } from './lib/useHealthMetrics.js'

vi.mock('./lib/useHealthMetrics.js', () => ({ useHealthMetrics: vi.fn() }))

const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

// Two Monday-started weeks: 31 Aug – 6 Sep and 7 – 13 Sep 2026.
const LOG = [
  { d: '2026-09-01', w: 81, t: 1 }, { d: '2026-09-03', w: 80, t: 2 },
  { d: '2026-09-07', w: 80.5, t: 3 }, { d: '2026-09-09', w: 79.5, t: 4 }, { d: '2026-09-13', w: 79, t: 5 },
]
function install(extra = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', bodyweight: clone(LOG), weekStart: 1, targetW: null }, extra)
  useStore.setState({ S, user: null })
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
  install()
  useHealthMetrics.mockReturnValue({ data: null })
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('weigh-ins sheet', () => {
  it('lists every weigh-in under its week, newest first, with the week\'s average and change', () => {
    weighInsSheet()
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Weigh-ins')
    expect(host.textContent).toContain('5 weigh-ins')
    expect(host.querySelector('.chart svg')).toBeTruthy()
    const weeks = [...host.querySelectorAll('[data-week]')]
    expect(weeks.map(w => w.dataset.week)).toEqual(['2026-09-07', '2026-08-31'])
    expect(weeks[0].textContent).toContain('Average 79.67 kg')
    expect(weeks[0].textContent).toContain('0.83')            // down from 80.50 the week before
    expect(weeks[1].textContent).toContain('Average 80.50 kg')
    expect(weeks[0].querySelectorAll('button[aria-label="Delete weigh-in"]')).toHaveLength(3)
    expect(weeks[1].querySelectorAll('button[aria-label="Delete weigh-in"]')).toHaveLength(2)
  })

  it('follows a Sunday week start', () => {
    install({ weekStart: 0 })
    weighInsSheet()
    expect([...mountTopSheet().querySelectorAll('[data-week]')].map(w => w.dataset.week)).toEqual(['2026-09-13', '2026-09-06', '2026-08-30'])
  })

  it('shows hundredths in the weekly average chart with one-decimal lifting weights', () => {
    install({ wdec: 1 })
    weighInsSheet()
    const chart = mountTopSheet().querySelector('.chart-i')
    const labels = [...chart.querySelectorAll('text')].map(text => text.textContent)
    expect(labels).toContain('80.50')
    act(() => chart.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 340 })))
    expect(chart.querySelector('.ctip').textContent).toContain('79.67 kg')
  })

  // The list is months of history scrolled on a phone: a stray tap on a trash button there must
  // not take a past weigh-in with it, so the list asks first.
  it('deletes a weigh-in from the list once that is confirmed', () => {
    weighInsSheet()
    const host = mountTopSheet()
    act(() => { host.querySelector('[data-week="2026-08-31"] button[aria-label="Delete weigh-in"]').click() })
    expect(useStore.getState().S.bodyweight).toHaveLength(5)
    expect(useUI.getState().sheets).toHaveLength(2)
    const ask = mountTopSheet()
    expect(ask.querySelector('h3').textContent).toBe('Delete weigh-in?')
    expect(ask.textContent).toContain('80.00 kg')
    act(() => { button(ask, 'Delete').click() })
    expect(useStore.getState().S.bodyweight.map(b => b.d)).toEqual(['2026-09-01', '2026-09-07', '2026-09-09', '2026-09-13'])
    expect(host.textContent).toContain('4 weigh-ins')
  })

  it('keeps the weigh-in when the question is cancelled', () => {
    weighInsSheet()
    const host = mountTopSheet()
    act(() => { host.querySelector('[data-week="2026-08-31"] button[aria-label="Delete weigh-in"]').click() })
    const ask = mountTopSheet()
    act(() => { button(ask, 'Cancel').click() })
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(useStore.getState().S.bodyweight).toHaveLength(5)
  })

  it('averages Janus and manual weigh-ins together and reveals Janus when a manual override is removed', () => {
    useHealthMetrics.mockReturnValue({ data: { body: { weight: [
      { d: '2026-09-03', kg: 81.25 },
      { d: '2026-09-04', kg: 79.75 },
    ] } } })
    weighInsSheet()
    const host = mountTopSheet()
    const week = host.querySelector('[data-week="2026-08-31"]')
    const janusRow = [...week.querySelectorAll('.list > div')].find(row => row.textContent.includes('Janus (read-only)'))
    expect(host.textContent).toContain('6 weigh-ins')
    expect(week.textContent).toContain('Average 80.25 kg')
    expect(janusRow.textContent).toContain('79.75 kg')
    expect(janusRow.querySelector('button')).toBeNull()
    expect(week.textContent).not.toContain('81.25 kg')
    expect(week.querySelectorAll('button[aria-label="Delete weigh-in"]')).toHaveLength(2)
    act(() => week.querySelector('button[aria-label="Delete weigh-in"]').click())
    const ask = mountTopSheet()
    act(() => button(ask, 'Delete').click())
    expect(week.textContent).toContain('81.25 kg')
    expect(week.textContent).toContain('Average 80.67 kg')
    expect(host.textContent).toContain('6 weigh-ins')
    expect(week.querySelectorAll('button[aria-label="Delete weigh-in"]')).toHaveLength(1)
  })

  // The log sheet's recent three are the ones just typed: a typo there still goes in one tap.
  it('still deletes one of the log sheet\'s recent weigh-ins in one tap', () => {
    install({ wdec: 1 })
    bwSheet()
    const log = mountTopSheet()
    expect(log.textContent).toContain('79.00 kg')
    act(() => { log.querySelector('button[aria-label="Delete weigh-in"]').click() })
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(useStore.getState().S.bodyweight).toHaveLength(4)
  })

  it('lets the user manually log weight from the empty state', () => {
    install({ bodyweight: [] })
    weighInsSheet()
    const host = mountTopSheet()
    expect(host.querySelector('.empty')).toBeTruthy()
    expect(host.querySelector('.chart')).toBeNull()
    act(() => button(host, 'Log weight').click())
    expect(mountTopSheet().querySelector('h3').textContent).toBe('Log body weight')
  })

  it('is reached from the log sheet once there are more weigh-ins than its recent three', () => {
    bwSheet()
    const log = mountTopSheet()
    expect(log.querySelectorAll('button[aria-label="Delete weigh-in"]')).toHaveLength(3)
    const all = button(log, 'All weigh-ins')
    expect(all).toBeTruthy()
    act(() => { all.click() })
    expect(mountTopSheet().querySelector('h3').textContent).toBe('Weigh-ins')

    useUI.setState({ sheets: [] })
    install({ bodyweight: clone(LOG).slice(0, 2) })
    bwSheet()
    expect(button(mountTopSheet(), 'All weigh-ins')).toBeUndefined()
  })
})
