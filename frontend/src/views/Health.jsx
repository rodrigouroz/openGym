import { useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Segmented } from '../components/ui.jsx'
import { HealthStatus } from '../components/HealthCards.jsx'
import { HealthChart, SleepStages } from '../components/HealthChart.jsx'
import { civilDay, formatHealthWeight, healthPeriod, mergedBodyFat, mergedBodyweight, metricFreshness, recoverySummary } from '../lib/health-metrics.js'
import { healthDate, healthDuration, healthNumber, healthSigned, healthTime } from '../lib/health-format.js'
import { dateLocale, t, tn } from '../lib/i18n.js'

const average = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

function Stale({ metric }) {
  return metric.state === 'stale' && <span className="health-fresh health-warn">
    <Icon name="warning" />{metric.lastDataDay ? t('Since {0}', healthDate(metric.lastDataDay)) : t('Out of date')}
  </span>
}

function Legend({ color = 'var(--acc)', dashed = false, partial = false, children }) {
  return <span><i className={dashed ? 'health-dash' : undefined} style={{ backgroundColor: dashed ? undefined : color, opacity: partial ? 0.5 : 1 }} />{children}</span>
}

function Composition({ S, data, period, freshness }) {
  const weights = mergedBodyweight(S, data)
  const fats = mergedBodyFat(S, data)
  if (!weights.length && !fats.length) return null
  const periodPoints = (entries, field) => entries.filter(p => p.d >= period.from && p.d <= period.to)
    .map(p => ({ d: p.d, y: p[field] }))
  const points = periodPoints(weights, 'w')
  const fatPoints = periodPoints(fats, 'pct')
  const lastWeight = weights.at(-1)
  const lastFat = fats.at(-1)
  const showWeightStale = lastWeight?.source === 'janus' && freshness.weight.state === 'stale'
  const duplicateFatStale = showWeightStale && freshness.weight.lastDataDay === freshness.bodyFat.lastDataDay
  const delta = values => values.length > 1 ? values.at(-1).y - values[0].y : null
  const weightDelta = delta(points)
  const fatDelta = delta(fatPoints)

  return <section className="card health-mcard">
    <div className="health-mhead"><h2>{t('Weight & body fat')}</h2>
      {showWeightStale
        ? <Stale metric={freshness.weight} />
        : points.length > 0 && <span className="health-fresh">{tn('{0} weigh-in', '{0} weigh-ins', points.length)}</span>}
    </div>
    <div className="health-mval">
      {lastWeight && <span className="health-value">{formatHealthWeight(lastWeight.w, dateLocale())} <small>{S.unit}</small></span>}
      {lastFat && <span className="health-value">{healthNumber(lastFat.pct, 1)} <small>{t('% body fat')}</small></span>}
    </div>
    {lastWeight && <div className="health-cmp">
      {t('Last weigh-in')} · {healthDate(lastWeight.d, true)}{lastWeight.source === 'manual' && <> · {t('Manual')}</>}
      {weightDelta !== null && <> · {t('{0} {1} in this period', healthSigned(weightDelta, 2), S.unit)}</>}
    </div>}
    {lastFat && <div className="health-cmp health-fat-date">
      {t('Last body fat reading')} · {healthDate(lastFat.d, true)}{lastFat.source === 'manual' && <> · {t('Manual')}</>}
      {fatDelta !== null && <> · {t('{0} pp in this period', healthSigned(fatDelta, 1))}</>}
      {lastFat.source === 'janus' && !duplicateFatStale && <Stale metric={freshness.bodyFat} />}
    </div>}
    {lastWeight && <HealthChart from={period.from} to={period.to} points={points} maxGap={3} decimals={2} label={t('Weight')} />}
    {lastFat && <HealthChart from={period.from} to={period.to} points={fatPoints} maxGap={3} compact decimals={1} color="var(--teal)" label={t('Body fat percentage')} />}
    <div className="health-legend">
      {lastWeight && <Legend>{t('Weight ({0})', S.unit)}</Legend>}
      {lastFat && <Legend color="var(--teal)">{t('Body fat (%)')}</Legend>}
    </div>
  </section>
}

function DailyMetric({ period, title, label, unit, legend, values, latest, freshness, kind, decimals = 0, sleep, steps }) {
  const points = period.daily.map(day => ({ d: day.d, y: values(day) }))
  const valid = points.filter(p => Number.isFinite(p.y))
  const mean = steps ? period.completedStepsAverage : average(valid.map(p => p.y))
  const partial = steps && latest?.d === period.partialDay
  const display = value => sleep ? healthDuration(value) : healthNumber(value, decimals)
  const comparison = mean === null ? null : steps
    ? t('Average {0} per day', healthNumber(mean))
    : sleep
      ? t('Average {0} ({1})', healthDuration(mean), tn('{0} night with data', '{0} nights with data', valid.length))
      : t('Average {0} {1}', healthNumber(mean, 1), unit)

  return <section className="card health-mcard">
    <div className="health-mhead"><h2>{title}</h2><Stale metric={freshness} /></div>
    <div className="health-mval">
      <span className="health-value">{display(sleep ? latest?.value?.asleepMin : latest?.value)}{unit && <> <small>{unit}</small></>}</span>
      <span className="health-cmp">
        {latest ? partial && latest.d === period.to ? t('Today, partial') : t('Latest: {0}', healthDate(latest.d, true)) : t('No data')}
        {partial && latest.d !== period.to && <> · {t('Partial')}</>}
        {comparison && <> · {comparison}</>}
      </span>
    </div>
    {sleep && <SleepStages sleep={latest?.value} />}
    <HealthChart points={points} from={period.from} to={period.to} kind={kind} label={label}
      average={sleep ? null : mean} partialDay={steps ? period.partialDay : null}
      formatAxis={sleep ? value => t('{0} h', healthNumber(value / 60)) : undefined} />
    {valid.length > 0 && <div className="health-legend">
      <Legend>{legend}</Legend>
      {steps && valid.some(p => p.d === period.partialDay) &&
        <Legend partial>{period.partialDay === period.to ? t('Today (partial)') : t('Partial')}</Legend>}
      {!sleep && mean !== null && <Legend dashed>{t('Period average')}</Legend>}
    </div>}
  </section>
}

function Wellness({ days }) {
  if (!days.length) return null
  return <section className="card health-mcard">
    <h2>{t('Wellness')}</h2>
    {days.map(({ d, wellness }) => {
      const { sleepQuality, energy, soreness, illness, proteinOk } = wellness
      const details = [
        sleepQuality != null && t('Sleep quality: {0}', healthNumber(sleepQuality)),
        energy != null && t('Energy: {0}', healthNumber(energy)),
        soreness != null && t('Soreness: {0}', healthNumber(soreness)),
        illness != null && (illness ? t('Illness reported') : t('No illness')),
        proteinOk === 'yes' && t('Protein goal met'),
        proteinOk === 'partial' && t('Protein goal partly met'),
        proteinOk === 'no' && t('Protein goal not met'),
      ].filter(Boolean)
      return <div className="health-event" key={d}>
        <div>{healthDate(d, true)}</div><div className="health-cmp">{details.join(' · ')}</div>
      </div>
    })}
  </section>
}

function Karate({ days }) {
  if (!days.length) return null
  return <section className="card health-mcard">
    <h2>{t('Karate')}</h2>
    {days.flatMap(({ d, karate }) => karate.map((session, i) => <div className="health-event" key={`${d}-${i}`}>
      <div>{session.title || t('Karate')} · {healthDate(d, true)}</div>
      <div className="health-cmp">{[
        t('{0} min', healthNumber(session.minutes)),
        t('RPE {0}', healthNumber(session.rpe)),
        session.rpeSource === 'rated' ? t('Rated') : t('Default RPE'),
        t('Load: {0}', healthNumber(session.load)),
      ].join(' · ')}</div>
    </div>))}
  </section>
}

function Synchronization({ health, freshness, today }) {
  const rows = [
    ['weight', t('Weight'), t('VeSync scale · Google Health')],
    ['bodyFat', t('Body fat'), t('VeSync scale · Google Health')],
    ['sleep', t('Sleep'), t('Google Health · sleep sessions')],
    ['hrv', 'HRV', t('Google Health · daily summary')],
    ['rhr', t('Resting heart rate'), t('Google Health · daily summary')],
    ['steps', t('Steps'), t('Google Health · daily summary')],
    ['features', t('Trends & recovery'), t('Janus daily calculation')],
  ]
  const offline = health.status === 'unavailable'
  const counts = rows.reduce((acc, [key]) => {
    acc[freshness[key].state]++
    return acc
  }, { fresh: 0, stale: 0, none: 0 })
  const timezone = health.data?.timezone

  return <section className="card health-mcard health-sync">
    <div className="health-mhead"><h2>{t('Janus synchronization')}</h2>
      <span className={`health-fresh${!offline && counts.stale ? ' health-warn' : ''}`}>
        <i className="health-dot" data-state={offline ? 'none' : counts.stale ? 'stale' : counts.none ? 'none' : 'fresh'} />
        {offline ? t('Offline') : counts.stale ? tn('{0} metric out of date', '{0} metrics out of date', counts.stale) : counts.none ? t('Awaiting data') : t('Up to date')}
      </span>
    </div>
    {rows.map(([key, label, source]) => {
      const { state, lastReceivedAt, lastDataDay } = freshness[key]
      const receivedDay = lastReceivedAt ? civilDay(new Date(lastReceivedAt), timezone) : null
      const when = receivedDay
        ? `${receivedDay === today ? t('Today') : healthDate(receivedDay, true)} ${healthTime(lastReceivedAt, timezone)}`
        : t('No data')
      return <div className="health-sync-row" key={key}>
        <div>{label}<div className="health-source">{source}</div></div>
        <div className="health-sync-meta">
          <div className={state === 'stale' ? 'health-warn' : undefined}>
            {state === 'stale' && <Icon name="warning" />}{when}
          </div>
          {lastReceivedAt && <div className="health-source">
            {lastDataDay && <>{key === 'features' ? t('Calculated through {0}', healthDate(lastDataDay)) : t('Last data: {0}', healthDate(lastDataDay))} · </>}
            {state === 'stale' ? t('Out of date') : t('Up to date')}
          </div>}
        </div>
      </div>
    })}
    <p className="health-cmp">{t('Times show when Janus last received or calculated each metric. After 36 h without an update, that metric is marked out of date.')}</p>
  </section>
}

export default function Health({ S, health }) {
  const [days, setDays] = useState(30)
  const { data } = health
  const now = Date.now()
  const period = healthPeriod(data, days, now)
  const latest = recoverySummary(data, now)
  const freshness = Object.fromEntries(['weight', 'bodyFat', 'sleep', 'hrv', 'rhr', 'steps', 'features']
    .map(key => [key, metricFreshness(data, key, now)]))
  const wellness = period.daily.filter(day => day.wellness).reverse()
  const karate = period.daily.filter(day => day.karate?.length).reverse()
  const hasJanus = data && (data.body.latestWeight || data.body.latestBodyFat || data.body.weight.length || data.body.bodyFat.length
    || data.daily.some(day => day.sleep?.asleepMin != null || day.hrvMs != null || day.rhrBpm != null
      || day.steps != null || day.wellness || day.karate?.length))
  const staleMetrics = [
    ['weight', t('Weight')], ['bodyFat', t('Body fat')],
    ['sleep', t('Sleep')], ['hrv', 'HRV'], ['rhr', t('Resting heart rate')], ['steps', t('Steps')],
  ].filter(([key]) => freshness[key].state === 'stale').map(([, label]) => label)

  return <>
    <Segmented className="health-range" value={days} onChange={setDays}
      options={[14, 30, 90].map(value => ({ value, label: t('{0} d', value) }))} />
    <HealthStatus health={health} />
    {health.status === 'ready' && staleMetrics.length > 0 && <div className="health-stale-banner" role="status">
      <Icon name="warning" /><div>
        <strong>{t('Out of date: {0}', new Intl.ListFormat(dateLocale()).format(staleMetrics))}</strong>
        <div>{t('Check whether these readings are up to date in Google Health.')}</div>
      </div>
    </div>}
    {health.status === 'ready' && !hasJanus && <div className="card health-empty health-empty-summary">
      <Icon name="heart" /><div>{t('There’s no health data from Janus yet.')}</div>
      <div>{t('When your first sleep, weigh-in or steps arrive, you’ll see the trends here.')}</div>
    </div>}
    <Composition S={S} data={data} period={period} freshness={freshness} />
    {!!hasJanus && <>
      <DailyMetric period={period} title={t('Sleep')} label={t('Minutes asleep per night')} legend={t('Hours asleep per night')}
        values={day => day.sleep?.asleepMin} latest={latest.sleep} freshness={freshness.sleep} kind="bar" sleep />
      <DailyMetric period={period} title="HRV" label={t('Heart rate variability')} legend={t('HRV (ms)')} unit="ms"
        values={day => day.hrvMs} latest={latest.hrv} freshness={freshness.hrv} decimals={1} />
      <DailyMetric period={period} title={t('Resting heart rate')} label={t('Resting heart rate')} legend={t('Resting heart rate ({0})', t('bpm'))} unit={t('bpm')}
        values={day => day.rhrBpm} latest={latest.rhr} freshness={freshness.rhr} />
      <DailyMetric period={period} title={t('Steps')} label={t('Steps per day')} legend={t('Steps per day')}
        values={day => day.steps} latest={latest.steps} freshness={freshness.steps} kind="bar" steps />
      <Wellness days={wellness} />
      <Karate days={karate} />
      <Synchronization health={health} freshness={freshness} today={period.to} />
    </>}
  </>
}
