import { describe, expect, it } from 'vitest'
import { progressionHint } from './progression-hint.js'

const entry = { id: '0025', rid: 'A', target: { repsMin: 8, reps: 12 } }
const work = { w: 40, r: 12, done: true, rir: 2 }
const timed = { mode: 'time', sec: 30, done: true }
const session = (day, sets = [work, work, work], rid = 'A') => ({
  d: `2026-12-${day}`,
  routineId: rid,
  entries: [{ id: entry.id, sets }],
})
const state = (...workouts) => ({
  unit: 'kg',
  active: { d: '2026-12-20', entries: [entry] },
  routines: [{ id: 'A', name: 'Torso A' }],
  plates: { kg: { 10: 1, 1.25: 1 } },
  workouts,
})

describe('progressionHint', () => {
  it('reads the newest consecutive sessions at one load, skipping warm-ups and normalizing RPE', () => {
    const latest = session('18', [{ w: 20, r: 6, done: true, warmup: true }, work, work, { w: 40, r: 12, done: true, rpe: 9 }])
    expect(progressionHint(state(latest, session('12'), session('15'), session('17', [{ ...work, w: 45 }], 'B')), entry))
      .toEqual({ sessions: 3, routine: 'Torso A', weight: 40, reps: [12, 12, 12], sameReps: true,
        rirMin: 1, rirMax: 2, repsMax: 12, nextWeight: 42.5 })
  })

  it.each([
    { r: 11 }, { rir: 0 }, { rir: undefined, rpe: 9.5 }, { rir: undefined },
    { w: 42.5 }, { w: 0 }, { done: false },
  ])('breaks the streak for a working set with %j', changes => {
    expect(progressionHint(state(session('12'), session('15'), session('18', [work, { ...work, ...changes }])), entry)).toBeNull()
  })

  it.each([
    ['timed', [timed]],
    ['mixed', [work, timed]],
  ])('breaks the streak for a %s session with completed timed work', (_, sets) => {
    expect(progressionHint(state(session('12'), session('15'), session('18', sets)), entry)).toBeNull()
  })

  it('skips a session with only warm-ups and unfinished work', () => {
    const latest = session('18', [{ ...work, warmup: true }, { ...timed, done: false }])
    expect(progressionHint(state(session('12'), session('15'), latest), entry)).toMatchObject({ sessions: 2 })
  })

  it('requires a range and two sessions on the workout date or earlier', () => {
    const S = state(session('15'), session('21'))
    expect(progressionHint(S, entry)).toBeNull()
    expect(progressionHint(state(session('15'), session('18')), { ...entry, target: { reps: 12 } })).toBeNull()
  })

  it('uses all distinct set results accurately and leaves the next weight open when the inventory stops', () => {
    const S = state(session('15'), session('18', [{ ...work, r: 13 }, work]))
    S.plates.kg = { 10: 1 }
    expect(progressionHint(S, entry)).toMatchObject({ sessions: 2, reps: [13, 12], sameReps: false, nextWeight: null })
  })
})
