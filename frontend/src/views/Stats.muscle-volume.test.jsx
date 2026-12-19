// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../lib/useHealthMetrics.js', () => ({ useHealthMetrics: () => ({ status: 'ready', data: null }) }))
import Stats from './Stats.jsx'

const NOW = new Date(2026, 8, 30, 12).getTime()
const mocks = vi.hoisted(() => ({ S: null }))

vi.mock('../store/useStore.js', () => ({ useStore: selector => selector({ S: mocks.S }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), calendarSheet: vi.fn(), workoutDetailSheet: vi.fn(),
  exerciseHistorySheet: vi.fn(), WorkoutRow: () => null, bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/LineChart.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({
  default: props => <div data-body-map={JSON.stringify(props.load)}>
    {props.onMuscle && <button onClick={() => props.onMuscle('chest')}>Select chest</button>}
  </div>,
  BodyMapLegend: () => <div data-body-map-legend />,
}))

const entry = (primary, count, secondary = [], extraSets = []) => ({
  id: `custom-${primary}`,
  exercise: { primaries: [primary], secondaries: secondary },
  sets: [...Array.from({ length: count }, () => ({ done: true })), ...extraSets],
})
const completed = (d, entries, fields) => ({
  id: d, d, start: new Date(`${d}T12:00:00`).getTime(), entries, ...fields,
})

let host, root
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  mocks.S = {
    unit: 'kg', body: 'male', effort: 'rir', targetW: null, bodyweight: [], exWeights: {},
    routines: [{ id: 'legs', name: 'Legs', ex: [{ id: 'custom-quads', sets: 2 }] }],
    customEx: [{ id: 'custom-quads', n: 'Squat', primaries: ['quads'], custom: true }],
    week: { 5: ['legs'] },
    workouts: [],
  }
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

const mount = () => act(() => root.render(<Stats />))
const volume = () => host.querySelector('.stats-muscle-volume')
const range = () => volume().querySelector('.stats-muscle-range')
const button = (container, label) => [...container.querySelectorAll('button')].find(node => node.textContent === label)
const click = (container, label) => act(() => button(container, label).click())
const row = muscle => volume().querySelector(`[data-muscle-volume="${muscle}"]`)
const value = muscle => row(muscle).querySelector('.v')
const note = () => volume().querySelector('.stats-muscle-plan-note')

describe('Stats muscle volume', () => {
  it('defaults to 30 days and lets 90 days and All include progressively older workouts', () => {
    mocks.S.workouts = [
      completed('2026-09-30', [entry('chest', 8)]),
      completed('2026-08-01', [entry('chest', 3)]),
      completed('2026-05-20', [entry('chest', 2)]),
    ]
    mount()

    expect([...range().querySelectorAll('button')].map(node => node.textContent)).toEqual(['30 days', '90 days', 'All'])
    expect(button(range(), '30 days').getAttribute('aria-pressed')).toBe('true')
    expect(value('chest').textContent).toBe('8 sets')
    click(range(), '90 days')
    expect(value('chest').textContent).toBe('11 sets')
    click(range(), 'All')
    expect(value('chest').textContent).toBe('13 sets')
  })

  it('weights only completed work sets, sorts by volume and marks only values below 15%', () => {
    mocks.S.workouts = [completed('2026-09-30', [
      entry('chest', 20, ['triceps'], [{ done: true, phase: 'warmup' }, { done: false }]),
      entry('abs', 3),
      entry('obliques', 2),
    ])]
    mount()

    const map = volume().querySelector('[role="img"][aria-label="Muscle map"] [data-body-map]')
    expect(JSON.parse(map.dataset.bodyMap)).toEqual({ chest: 20, triceps: 8, abs: 3, obliques: 2 })
    expect(map.querySelector('button')).toBeNull()
    const rows = [...volume().querySelectorAll('[data-muscle-volume]')]
    expect(rows.slice(0, 4).map(node => node.dataset.muscleVolume)).toEqual(['chest', 'triceps', 'abs', 'obliques'])
    expect(value('triceps').textContent).toBe('8 sets')
    expect(row('triceps').querySelector('i').style.width).toBe('40%')
    expect(value('abs').classList.contains('stats-muscle-weak')).toBe(false)
    expect(value('obliques').classList.contains('stats-muscle-weak')).toBe(true)
    expect(value('calves').classList.contains('stats-muscle-weak')).toBe(true)
    expect(value('adductors').classList.contains('stats-muscle-weak')).toBe(true)
    expect(volume().querySelector('.stats-muscle-insight').textContent)
      .toContain('In the last 30 days, you barely trained legs: quads, hamstrings, calves, glutes and adductors.')
    expect(note().textContent).toBe('Your plan has leg training on Friday; none was logged in this period.')
    for (const muscle of ['serratus', 'tibialis', 'hip-flexors', 'lower-back']) {
      expect(row(muscle)).toBeNull()
    }
  })

  it('skips the plan note when a leg-focused workout is recorded or legs are not on the schedule', () => {
    mocks.S.workouts = [
      completed('2026-09-30', [entry('chest', 20)]),
      completed('2026-09-20', [entry('quadriceps', 1)]),
    ]
    mount()
    expect(volume().querySelector('.stats-muscle-insight')).toBeTruthy()
    expect(note()).toBeNull()
    mocks.S = { ...mocks.S, week: {}, workouts: mocks.S.workouts.slice(0, 1) }
    mount()
    expect(note()).toBeNull()
  })

  it('shows the empty 30-day state and switches to older workouts with its shortcut', () => {
    mocks.S.workouts = [completed('2026-08-01', [entry('chest', 3)])]
    mount()
    expect(volume().textContent).toContain('No workouts in the last 30 days.')
    expect(volume().querySelector('[data-body-map]')).toBeNull()
    click(volume().querySelector('.stats-muscle-empty'), '90 days')
    expect(button(range(), '90 days').getAttribute('aria-pressed')).toBe('true')
    expect(value('chest').textContent).toBe('3 sets')
  })

  it('keeps the chosen range when switching through the interactive fatigue and strength tabs', () => {
    mocks.S.workouts = [completed('2026-09-30', [entry('chest', 8)])]
    mount()
    click(range(), '90 days')
    const card = volume().parentElement
    click(card, 'Fatigue')
    click(card, 'Select chest')
    expect(card.querySelector('h2').textContent).toBe('Fatigue')
    expect(card.querySelector('.mrow .nm').textContent).toBe('Chest')
    click(card, 'Strength')
    expect(card.querySelector('h2').textContent).toBe('Strength')
    expect(card.querySelector('h4').textContent).toBe('Exercises · Chest')
    click(card, 'Muscles')
    expect(button(range(), '90 days').getAttribute('aria-pressed')).toBe('true')
  })
})
