import { useEffect, useState, useSyncExternalStore } from 'react'
import { getHealthSnapshot, HEALTH_STALE_MS, loadHealthMetrics, subscribeHealth } from './health-metrics.js'

const retry = () => loadHealthMetrics({ force: true })

export function useHealthMetrics() {
  const snapshot = useSyncExternalStore(subscribeHealth, getHealthSnapshot)
  const [, setClock] = useState(0)
  useEffect(() => { loadHealthMetrics() }, [snapshot])
  useEffect(() => {
    if (!snapshot.data) return
    const deadlines = Object.values(snapshot.data.freshness || {}).map(reading =>
      Date.parse(reading?.lastReceivedAt || reading?.computedAt) + HEALTH_STALE_MS)
    let timer
    const schedule = () => {
      const now = Date.now()
      const nextStale = Math.min(...deadlines.filter(deadline => deadline > now))
      timer = setTimeout(() => {
        setClock(clock => clock + 1)
        schedule()
      }, Math.min(60000, nextStale - now))
    }
    schedule()
    return () => clearTimeout(timer)
  }, [snapshot.data])
  return { ...snapshot, retry }
}
