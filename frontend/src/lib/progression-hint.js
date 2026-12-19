import { sessionHistory } from './backfill.js'
import { entryAs, entryDbLoad, ownedUp, ownedWeightsFor } from './dumbbells.js'
import { rirOf } from './effort.js'
import { isAssisted } from './exercises.js'
import { todayISO } from './format.js'
import { entryExcluded, entryRoutineId, modeOf, workoutAt, workoutDay } from './history.js'
import { nextPlateWeight } from './plates.js'
import { plannedConfigOf } from './session-start.js'
import { hasCompletedWork, isSideSet, isWarmupRow, modeForSet } from './workout-model.js'

export function progressionHint(S, entry) {
  const cfg = { ...plannedConfigOf(entry), id: entry.id }
  const repsMax = Number(cfg.reps)
  if (entryExcluded(S.active, entry) || isAssisted(entry.id) || modeOf(cfg) !== 'reps' ||
      !(cfg.repsMin > 0 && cfg.repsMin < repsMax)) return null

  const rid = entryRoutineId(S.active, entry)
  const today = S.active?.d || todayISO()
  const workouts = (sessionHistory(S).workouts || []).filter(w => {
    const day = workoutDay(w)
    return day && day <= today && !(day === today && w.start > S.active?.start)
  }).sort((a, b) => workoutAt(b) - workoutAt(a))
  let sessions = 0, weight, latestReps, rirMin = Infinity, rirMax = -Infinity
  let sameReps = true

  for (const w of workouts) {
    const entries = (w.entries || []).filter(e =>
      e?.id === entry.id && entryRoutineId(w, e) === rid && !entryExcluded(w, e))
    const rows = entries.flatMap(e => (entryAs(e, entryDbLoad(entry)).sets || [])
      .filter(s => !isWarmupRow(s))
      .map(set => ({ set, target: e.target })))
    if (!rows.some(({ set }) => hasCompletedWork(set))) continue

    const reps = []
    const ratings = []
    const meetsTarget = set => {
      const load = Number(set.w)
      const rir = Number(rirOf(set))
      weight ??= load
      if (!set.done || !Number.isFinite(load) || !(load > 0) || load !== weight ||
          !Number.isFinite(rir) || rir < 1) return false
      ratings.push(rir)
      return true
    }
    const qualifies = rows.every(({ set: row, target }) => {
      if (modeForSet(row, target) !== 'reps') return false
      if (isSideSet(row)) {
        const { L, R } = row.sides
        reps.push(`${L.r}+${R.r}`)
        return L.r >= Math.ceil(repsMax / 2) && R.r >= Math.floor(repsMax / 2) &&
          meetsTarget(L) && meetsTarget(R)
      }
      reps.push(Number(row.r))
      return row.r >= repsMax && meetsTarget(row)
    })
    if (!qualifies) break
    latestReps ??= reps
    sameReps &&= reps.join('/') === latestReps.join('/')
    sessions++
    rirMin = Math.min(rirMin, ...ratings)
    rirMax = Math.max(rirMax, ...ratings)
  }

  if (sessions < 2) return null
  const owned = ownedWeightsFor(S, cfg)
  const nextWeight = owned ? ownedUp(owned, weight) : nextPlateWeight(S, cfg, weight)
  return {
    sessions, weight, reps: latestReps, sameReps, rirMin, rirMax, repsMax, nextWeight,
    routine: S.routines?.find(r => r.id === rid)?.name || null,
  }
}
