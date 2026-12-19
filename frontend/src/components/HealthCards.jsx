import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { HealthChart } from './HealthChart.jsx'
import { dateLocale, t } from '../lib/i18n.js'
import { civilDay, convertJanusWeight, daysBetween, formatHealthWeight, healthPeriod, mergedBodyFat, mergedBodyweight, metricFreshness, recoverySummary } from '../lib/health-metrics.js'
import { healthDate, healthDuration, healthNumber, healthSigned, healthTime } from '../lib/health-format.js'
import '../health-home.css'

export function HealthStatus({ health }) {
  const { data, cachedAt, status, refreshing, retry } = health
  if (status === 'loading' && !data) {
    return <div className="health-status small muted" role="status">{t('Loading Janus health data…')}</div>
  }
  if (status === 'denied') {
    return <div className="health-status health-status-banner" role="status">
      <Icon name="lock" />{t('Access to Janus health data was denied.')}
    </div>
  }
  if (status !== 'unavailable') return null

  const timezone = data?.timezone
  const savedDay = cachedAt ? civilDay(cachedAt, timezone) : null
  return <div className="health-status health-status-banner">
    <Icon name="cloudSlash" />
    <div role="status">
      <strong>{t('Janus is unavailable')}</strong>
      {savedDay && <div className="muted">
        {savedDay === civilDay(Date.now(), timezone)
          ? t('Saved today at {0}', healthTime(cachedAt, timezone))
          : t('Saved on {0} at {1}', healthDate(savedDay), healthTime(cachedAt, timezone))}
      </div>}
      <div className="muted">{t('You can still train as usual.')}</div>
    </div>
    <Button size="sm" disabled={refreshing} onClick={retry}>{t('Retry')}</Button>
  </div>
}

function StaleReading() {
  return <span className="health-fresh health-warn"><Icon name="warning" />{t('Out of date')}</span>
}

export function RecoveryTodayCard({ health, onOpen }) {
  const now = Date.now()
  const { data } = health
  const { today, sleep, hrv, rhr, steps, lowRecovery, sleepComparison, partialDay } = recoverySummary(data, now)
  const metrics = [
    { key: 'sleep', label: t('Sleep'), icon: 'moon', reading: sleep, value: sleep && healthDuration(sleep.value.asleepMin) },
    { key: 'hrv', label: t('HRV'), icon: 'bolt', reading: hrv, value: hrv && healthNumber(hrv.value, Number.isInteger(hrv.value) ? 0 : 1), unit: 'ms' },
    { key: 'rhr', label: t('Resting HR'), icon: 'heart', reading: rhr, value: rhr && healthNumber(rhr.value), unit: t('bpm') },
    { key: 'steps', label: t('Steps'), icon: 'steps', reading: steps, value: steps && healthNumber(steps.value) },
  ]
  const receivedAt = metrics.map(({ key }) => metricFreshness(data, key, now).lastReceivedAt).filter(Boolean).sort().at(-1)
  const receivedDay = receivedAt && civilDay(receivedAt, data?.timezone)
  const sleepDelta = sleepComparison && healthSigned(sleepComparison.delta)
  return <section className="card health-home-card health-recovery-card" aria-label={t('Recovery today')}>
    <div className="health-home-heading">
      <h2>{t('Recovery today')}</h2>
      {receivedAt && <span className="health-fresh">Janus · {receivedDay === today ? t('today') : healthDate(receivedDay)} {healthTime(receivedAt, data?.timezone)}</span>}
    </div>
    {metrics.some(metric => metric.reading) ? <dl className="health-recovery-grid">
      {metrics.map(({ key, label, icon, reading, value, unit }) => {
        const stale = reading && metricFreshness(data, key, now).state === 'stale'
        return <div key={key}>
          <dt><Icon name={icon} />{label}</dt>
          <dd className="health-recovery-value">{value ?? '–'}{value && unit && <small> {unit}</small>}</dd>
          {reading && <dd className="health-recovery-date">
            <span><time dateTime={reading.d}>{healthDate(reading.d)}</time>
              {key === 'steps' && reading.d === partialDay && <> · {t('Partial')}</>}
            </span>
            {stale && <StaleReading />}
          </dd>}
        </div>
      })}
    </dl> : health.status === 'ready' && <div className="muted small">{t('No recovery data from Janus yet.')}</div>}
    {(lowRecovery || sleepComparison) && <div className="health-recovery-note">
      <Icon name="chart" />
      <div>
        {lowRecovery && <><strong>{t('Yesterday was marked as a low recovery day.')}</strong>{' '}</>}
        {sleepComparison && <>{t('You slept {0} last night.', healthDuration(sleep.value.asleepMin))}{' '}</>}
        {sleepComparison && (sleepComparison.baseline === 'average'
          ? t('{0} min compared with your 14-day sleep average.', sleepDelta)
          : t('{0} min compared with the previous night.', sleepDelta))}
      </div>
    </div>}
    <div className="health-recovery-footer">
      {sleepComparison && <span className="small muted">{sleepComparison.baseline === 'average'
        ? t('Compared with your 14-day average') : t('Compared with the previous night')}</span>}
      <Button size="sm" variant="ghost" className="health-recovery-open" trailingIcon="chevronRight" onClick={onOpen}>{t('View Health')}</Button>
    </div>
  </section>
}

export function BodyCompositionCard({ S, health, onWeighIns }) {
  const { data } = health
  const now = Date.now()
  const { from, to } = healthPeriod(data, 30, now)
  const weights = mergedBodyweight(S, data)
  const weight = weights.at(-1)
  const previous = weights.at(-2)
  const fat = mergedBodyFat(S, data).at(-1)
  const delta = previous ? weight.w - previous.w : 0
  const weightText = value => formatHealthWeight(value, dateLocale())
  const showDelta = weightText(Math.abs(delta)) !== weightText(0)
  const goalDelta = S.targetW && weight ? S.targetW - weight.w : 0
  const remaining = weightText(Math.abs(goalDelta))
  const staleWeight = weight?.source === 'janus' && metricFreshness(data, 'weight', now).state === 'stale'
  const staleFat = fat?.source === 'janus' && metricFreshness(data, 'bodyFat', now).state === 'stale'
  const age = weight ? daysBetween(weight.d, to) : 0
  const trendKg = data?.body?.weightTrend7dKg
  const showTrend = weight?.source === 'janus' && !staleWeight && Number.isFinite(trendKg)
  const points = weights.filter(({ d }) => d >= from && d <= to).map(({ d, w }) => ({ d, y: w }))
  return <section className="card health-home-card" aria-label={t('Weight & body fat')}>
    <div className="health-home-heading">
      <h2>{t('Weight & body fat')}</h2>
      {(weight || fat) && <span className="health-fresh">{(weight || fat).source === 'janus' ? t('From Janus') : t('Manual')}</span>}
    </div>
    {(weight || fat) ? <>
      <div className="health-composition-values">
        {weight && <div className="health-composition-reading">
          <span className="big">{weightText(weight.w)} <small>{S.unit}</small></span>
          {showDelta && <span className="health-weight-delta">
            <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} />{healthNumber(Math.abs(delta), 2)}
          </span>}
        </div>}
        {fat && <div className="health-composition-reading health-composition-fat">
          <strong>{healthNumber(fat.pct, 1)} %</strong><span className="small muted">{t('fat')}</span>
        </div>}
      </div>
      {weight && <div className={`health-composition-date${staleWeight ? ' health-warn' : ''}`}>
        {staleWeight && <Icon name="warning" />} {t('Last weigh-in')} · <time dateTime={weight.d}>{healthDate(weight.d, true)}</time>
        {staleWeight && age > 0 && <> · {age === 1 ? t('1 day ago') : t('{0} days ago', age)}</>}
        {weight.source === 'manual' && <> · {t('Manual')}</>}
      </div>}
      {fat && (staleFat || fat.d !== weight?.d || fat.source !== weight?.source) && <div className="health-composition-date">
        {t('Last body fat reading')} · <time dateTime={fat.d}>{healthDate(fat.d, true)}</time>
        {fat.source === 'manual' && <> · {t('Manual')}</>}
        {staleFat && <> · <StaleReading /></>}
      </div>}
      {showTrend && <div className="health-composition-date">{t('7-day trend: {0}', `${healthSigned(convertJanusWeight(trendKg, S.unit), 2)} ${S.unit}`)}</div>}
      {!!S.targetW && weight && <div className="health-weight-goal small">
        <Icon name="target" />
        <span>{t('Goal')} {weightText(S.targetW)} {S.unit} · {remaining === weightText(0)
          ? t('reached!')
          : t(goalDelta > 0 ? '{0} to gain' : '{0} to lose', `${remaining} ${S.unit}`)}</span>
      </div>}
      {points.length > 0 && <HealthChart points={points} from={from} to={to} compact decimals={2} maxGap={3}
        label={t('Body weight over the last 30 days')} />}
    </> : <div className="muted small">{S.weighIn === false
      ? t('No weigh-ins yet. Log your weight to start the curve.')
      : t("No weigh-ins yet. Log your weight to start the curve (we also ask before every workout).")}</div>}
    <div className="health-home-actions">
      <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={onWeighIns}>{t('All weigh-ins')}</Button>
    </div>
  </section>
}
