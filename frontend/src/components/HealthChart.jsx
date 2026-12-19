import { t } from '../lib/i18n.js'
import { daysBetween } from '../lib/health-metrics.js'
import { healthDate, healthDuration, healthNumber } from '../lib/health-format.js'

export function HealthChart({
  points, from, to, kind = 'line', color = 'var(--acc)', average, partialDay, label,
  compact = false, decimals = 0, formatAxis, maxGap = 1,
}) {
  const observed = points.filter(p => p.d >= from && p.d <= to && Number.isFinite(p.y))
    .sort((a, b) => a.d.localeCompare(b.d))
  if (!observed.length) return <div className="health-empty">{t('No data in this period.')}</div>

  const bars = kind === 'bar'
  const height = compact ? 84 : 104
  const left = 36, right = 322, top = 8, bottom = height - 20
  const span = daysBetween(from, to)
  const step = (right - left) / Math.max(1, span + Number(bars))
  const x = d => left + step * (daysBetween(from, d) + (bars || !span ? 0.5 : 0))

  const values = observed.map(p => p.y)
  if (Number.isFinite(average)) values.push(average)
  const lo = bars ? 0 : Math.min(...values)
  const hi = Math.max(...values)
  const padding = bars ? hi * 0.12 || 1 : (hi - lo) * 0.2 || 1
  const floor = bars ? 0 : lo - padding
  const ceiling = hi + padding
  const y = value => top + (ceiling - value) * (bottom - top) / (ceiling - floor)
  const ticks = lo === hi ? [lo] : [lo, hi]
  const format = formatAxis || (value => healthNumber(value, decimals))
  const line = observed.map((p, i) => {
    const connected = i > 0 && daysBetween(observed[i - 1].d, p.d) <= maxGap
    return `${connected ? 'L' : 'M'}${x(p.d).toFixed(2)} ${y(p.y).toFixed(2)}`
  }).join(' ')

  return <div className="health-chart">
    <svg viewBox={`0 0 330 ${height}`} role="img" aria-label={label}>
      {ticks.map(value => <g key={value}>
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--sep)" strokeWidth=".5" />
        <text x={left - 6} y={y(value) + 4} textAnchor="end">{format(value)}</text>
      </g>)}
      {bars ? observed.map(p => {
        const width = Math.max(2, step * 0.66)
        const length = Math.max(1, y(0) - y(p.y))
        return <rect key={p.d} x={x(p.d) - width / 2} y={y(0) - length} width={width} height={length}
          rx="1.5" fill={color} opacity={p.d === partialDay ? 0.5 : 1} />
      }) : <>
        <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {observed.map(p => <circle key={p.d} cx={x(p.d)} cy={y(p.y)} r={observed.length > 20 ? 2 : 3} fill={color} />)}
      </>}
      {Number.isFinite(average) && <line x1={left} x2={right} y1={y(average)} y2={y(average)}
        stroke="var(--label-2)" strokeDasharray="3 4" />}
      <text x={left} y={height - 4}>{healthDate(from)}</text>
      {to !== from && <text x={right} y={height - 4} textAnchor="end">{healthDate(to)}</text>}
    </svg>
  </div>
}

export function SleepStages({ sleep }) {
  if (!sleep) return null
  const stages = [
    { minutes: sleep.deepMin, color: 'var(--indigo)', label: t('Deep') },
    { minutes: sleep.remMin, color: 'var(--teal)', label: 'REM' },
    { minutes: sleep.lightMin, color: 'color-mix(in srgb, var(--teal) 40%, var(--surface-3))', label: t('Light sleep') },
    { minutes: sleep.awakeMin, color: 'var(--surface-3)', label: t('Awake'), awake: true },
  ].filter(stage => Number.isFinite(stage.minutes) && stage.minutes >= 0)
  if (!stages.some(stage => !stage.awake && stage.minutes > 0)) return null
  return <>
    <div className="health-stages" role="img" aria-label={t('Sleep stages')}>
      {stages.filter(stage => stage.minutes > 0).map(stage => <span key={stage.label}
        style={{ flexGrow: stage.minutes, background: stage.color }} />)}
    </div>
    <div className="health-legend health-stage-legend">
      {stages.map(stage => <span key={stage.label}><i style={{ background: stage.color }} />
        {stage.label} {stage.awake ? t('{0} min', healthNumber(stage.minutes)) : healthDuration(stage.minutes)}
      </span>)}
    </div>
  </>
}
