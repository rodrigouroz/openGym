// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { URL as FileURL } from 'node:url'
import { StrictMode, act } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BodyCompositionCard } from '../components/HealthCards.jsx'
import { HEALTH_CACHE_KEY, loadHealthMetrics, resetHealthMetrics } from '../lib/health-metrics.js'
import { setLang } from '../lib/i18n.js'
import { useHealthMetrics } from '../lib/useHealthMetrics.js'
import Health from './Health.jsx'
import Stats from './Stats.jsx'

const S = vi.hoisted(() => ({ unit: 'kg', wdec: 1, bodyweight: [], measurements: [], workouts: [], routines: [] }))
const api = vi.hoisted(() => vi.fn())
vi.mock('../lib/api.js', async importOriginal => ({ ...await importOriginal(), api }))
vi.mock('../store/useStore.js', () => ({
  useStore: Object.assign(selector => selector({ S }), { getState: () => ({ S }) }),
}))

const generatedAt = '2026-12-19T17:05:00Z'
const today = '2026-12-19'
const oldDay = '2026-11-28'
const healthData = {
  ok: true, status: 'ok', generatedAt, timezone: 'America/Argentina/Buenos_Aires',
  days: 90, from: '2026-09-21', to: today,
  freshness: {
    weight: { lastReceivedAt: '2026-12-15T12:00:00Z', lastDataDay: '2026-12-15' },
    hrv: { lastReceivedAt: '2026-12-16T12:00:00Z', lastDataDay: '2026-12-16' },
    sleep: { lastReceivedAt: generatedAt, lastDataDay: today },
    steps: { lastReceivedAt: generatedAt, lastDataDay: today },
    features: { computedAt: generatedAt, lastDay: '2026-12-18' },
  },
  body: {
    weight: [{ d: '2026-10-19', kg: 72.2 }, { d: '2026-12-15', kg: 72.45 }],
    bodyFat: [{ d: '2026-12-15', pct: 18.8 }],
    latestWeight: { d: '2026-12-15', kg: 72.45 },
    latestBodyFat: { d: '2026-12-15', pct: 18.8 },
  },
  daily: [
    { d: oldDay, wellness: { energy: 2, sleepQuality: 3, soreness: 1, illness: false, proteinOk: 'partial' },
      karate: [{ title: 'Dojo', minutes: 90, rpe: 6, rpeSource: 'rated', load: 540 },
        { title: 'Kata', minutes: 30, rpe: 4, rpeSource: 'default', load: 120 }] },
    { d: '2026-12-14', hrvMs: 22, steps: 0 },
    { d: '2026-12-15', hrvMs: 24, steps: 6000 },
    { d: '2026-12-16', hrvMs: null },
    { d: '2026-12-17', hrvMs: 26 },
    { d: today, sleep: { asleepMin: 410, deepMin: 88, remMin: 124, lightMin: 198, awakeMin: 6 }, steps: 2083 },
  ],
  today: { d: today, partial: true, steps: 2083 },
}
const ready = { data: healthData, status: 'ready', cachedAt: generatedAt }

function StatsRoute() {
  const loc = useLocation()
  return <Stats search={loc.search} />
}

function LiveHealth() {
  return <Health S={S} health={useHealthMetrics()} />
}

let host, root
const render = async element => act(async () => { root.render(element) })
const button = label => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === label)
const click = async label => {
  expect(button(label), label).toBeTruthy()
  await act(async () => { button(label).click() })
}
const chart = label => host.querySelector(`svg[role="img"][aria-label="${label}"]`)
const section = title => [...host.querySelectorAll('section')].find(node => node.querySelector('h2')?.textContent === title)

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(generatedAt))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  api.mockReset().mockResolvedValue(healthData)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  S.bodyweight = []
  delete S.targetW
  resetHealthMetrics()
  localStorage.clear()
  history.replaceState(null, '', '/')
  await setLang('en')
  vi.restoreAllMocks()
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

it('preserves hundredths in the Progreso bodyweight tooltip and 30-day change', async () => {
  S.bodyweight = [{ d: oldDay, w: 72.42 }]
  S.targetW = 72.48
  history.replaceState(null, '', '/#/stats')
  await render(<HashRouter><Routes><Route path="/stats" element={<StatsRoute />} /></Routes></HashRouter>)

  const weightChart = host.querySelector('.chart-i')
  const latestPoint = weightChart.querySelector('svg circle')
  await act(async () => {
    weightChart.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: Number(latestPoint.getAttribute('cx')) }))
  })

  const weightTile = [...host.querySelectorAll('.tile')].find(tile => tile.querySelector('.l').textContent === 'Weight 30d')
  expect.soft(weightChart.querySelector('.ctip').textContent).toContain('72.45 kg')
  expect.soft(weightTile.querySelector('.v').textContent).toBe('+0.03 kg')
  expect.soft(button('72.48')).toBeTruthy()
  expect.soft(weightChart.querySelector('text[fill="var(--yellow)"]').textContent).toBe('72.48')
})

it('shows 0.03 kg remaining on Home at 72.45 kg with a 72.48 kg goal', async () => {
  await render(<BodyCompositionCard S={{ ...S, targetW: 72.48 }} health={ready} />)
  expect(host.querySelector('.health-weight-goal').textContent).toBe('Goal 72.48 kg · 0.03 kg to gain')
})

describe('Progreso → Salud', () => {
  it('hydrates a direct link, keeps filters client-side and follows URL navigation', async () => {
    history.replaceState(null, '', '/#/stats?tab=health')
    await render(<StrictMode><HashRouter><Routes><Route path="/stats" element={<StatsRoute />} /></Routes></HashRouter></StrictMode>)
    expect(button('Health').getAttribute('aria-pressed')).toBe('true')
    expect(button('30 d').getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('.tiles')).toBeNull()
    expect(host.textContent).not.toContain('Activity (last 12 months)')
    expect(chart('Weight').querySelectorAll('circle')).toHaveLength(1)
    expect([...chart('Weight').querySelectorAll('text')].map(text => text.textContent)).toContain('72.45')
    expect(section('Wellness').textContent).toContain('Protein goal partly met')
    expect(section('Karate').textContent).toMatch(/Rated.*540.*Default RPE.*120/s)

    await click('14 d')
    expect(section('Wellness')).toBeUndefined()
    expect(section('Karate')).toBeUndefined()
    await click('90 d')
    expect(chart('Weight').querySelectorAll('circle')).toHaveLength(2)
    expect(api).toHaveBeenCalledExactlyOnceWith('/api/health-metrics?days=90', { cache: 'no-store' })

    for (const title of ['Muscles', 'Fatigue', 'Strength']) {
      await click(title)
      expect(location.hash).toContain('?tab=' + (title === 'Muscles' ? 'balance' : title.toLowerCase()))
      expect(host.querySelector('.tiles')).toBeTruthy()
      expect(host.textContent).toContain('Activity (last 12 months)')
      expect(section('Janus synchronization')).toBeUndefined()
    }
    await act(async () => {
      history.back()
      await vi.waitFor(() => expect(location.hash).toBe('#/stats?tab=fatigue'))
    })
    expect(button('Fatigue').getAttribute('aria-pressed')).toBe('true')
  })

  it('draws missing-day gaps, real zero steps, a partial bar and each stale reading independently', async () => {
    await render(<Health S={S} health={ready} />)
    expect(chart('Heart rate variability').querySelector('path').getAttribute('d')).toMatch(/^M.*L.*M/)
    expect(chart('Heart rate variability').querySelectorAll('circle')).toHaveLength(3)
    expect(chart('Heart rate variability').querySelector('line[stroke-dasharray]')).toBeTruthy()
    const bars = [...chart('Steps per day').querySelectorAll('rect')]
    expect(bars).toHaveLength(3)
    expect(bars.at(-1).getAttribute('opacity')).toBe('0.5')
    expect(section('Steps').textContent).toContain('Average 3,000 per day')
    expect(section('Steps').textContent).toContain('Today, partial')
    expect(section('HRV').querySelector('.health-warn')).toBeTruthy()
    expect(section('Sleep').querySelector('.health-warn')).toBeNull()
    expect(section('Sleep').querySelector('[aria-label="Sleep stages"]')).toBeTruthy()
    expect(section('Sleep').textContent).toContain('1 night with data')
    expect(section('Janus synchronization').querySelectorAll('.health-sync-row')).toHaveLength(7)
    expect(section('Janus synchronization').textContent).toContain('Calculated through')
  })

  it('breaks the weight and body fat curves from Nov 21 to Dec 13 and connects Dec 13 to Dec 15', async () => {
    const body = {
      ...healthData.body,
      weight: [{ d: '2026-11-21', kg: 73 }, { d: '2026-12-13', kg: 72.5 }, ...healthData.body.weight],
      bodyFat: [{ d: '2026-11-21', pct: 19 }, { d: '2026-12-13', pct: 18.9 }, ...healthData.body.bodyFat],
    }
    await render(<Health S={S} health={{ ...ready, data: { ...healthData, body } }} />)
    for (const label of ['Weight', 'Body fat percentage']) {
      const path = chart(label).querySelector('path').getAttribute('d')
      expect(path.match(/[ML]/g), label).toEqual(['M', 'M', 'L'])
    }
  })

  it('shows a neutral upper banner when only weight and body fat are out of date', async () => {
    const freshness = {
      ...healthData.freshness,
      bodyFat: healthData.freshness.weight,
      hrv: { lastReceivedAt: generatedAt, lastDataDay: '2026-12-17' },
    }
    await render(<Health S={S} health={{ ...ready, data: { ...healthData, freshness } }} />)
    const banner = host.querySelector('.health-stale-banner')
    expect(banner?.querySelector('strong').textContent).toBe('Out of date: Weight and Body fat')
    expect(banner.textContent).not.toMatch(/watch/i)
  })

  it.each([
    ['the same stale date', '2026-12-15', '2026-12-15', ['Since 15 Dec']],
    ['different stale dates', '2026-12-15', '2026-12-14', ['Since 15 Dec', 'Since 14 Dec']],
    ['no stale dates', null, null, ['Out of date']],
  ])('shows the expected composition badges with %s', async (_, weightDay, fatDay, badges) => {
    const freshness = {
      ...healthData.freshness,
      weight: { ...healthData.freshness.weight, lastDataDay: weightDay },
      bodyFat: { ...healthData.freshness.weight, lastDataDay: fatDay },
    }
    await render(<Health S={S} health={{ ...ready, data: { ...healthData, freshness } }} />)
    expect([...section('Weight & body fat').querySelectorAll('.health-warn')].map(badge => badge.textContent)).toEqual(badges)
  })

  it.each(['manual', 'fresh'])('keeps the body fat badge when the latest weight is %s', async source => {
    const freshness = {
      ...healthData.freshness,
      weight: source === 'fresh' ? { ...healthData.freshness.weight, lastReceivedAt: generatedAt } : healthData.freshness.weight,
      bodyFat: healthData.freshness.weight,
    }
    const state = source === 'manual' ? { ...S, bodyweight: [{ d: today, w: 72.5 }] } : S
    await render(<Health S={state} health={{ ...ready, data: { ...healthData, freshness } }} />)
    const card = section('Weight & body fat')
    expect(card.querySelector('.health-mhead .health-warn')).toBeNull()
    expect(card.querySelector('.health-fat-date .health-warn')?.textContent).toBe('Since 15 Dec')
  })

  it('shows only one No data line for a sync row without a received timestamp', async () => {
    await render(<Health S={S} health={ready} />)
    const row = [...section('Janus synchronization').querySelectorAll('.health-sync-row')]
      .find(row => row.textContent.startsWith('Resting heart rate'))
    const meta = row.querySelector('.health-sync-meta')
    expect(meta.textContent.trim()).toBe('No data')
    expect(meta.querySelector('.health-source')).toBeNull()
  })

  it('centers the warning icon inline with the received date in stale sync rows', async () => {
    const freshness = { ...healthData.freshness, bodyFat: healthData.freshness.weight }
    await render(<Health S={S} health={{ ...ready, data: { ...healthData, freshness } }} />)
    const style = document.createElement('style')
    style.textContent = readFileSync(new FileURL('../health-home.css', import.meta.url), 'utf8')
    host.append(style)

    for (const label of ['Weight', 'Body fat']) {
      const row = [...section('Janus synchronization').querySelectorAll('.health-sync-row')]
        .find(row => row.textContent.startsWith(label))
      const when = row.querySelector('.health-sync-meta svg')?.parentElement
      expect(when?.textContent.trim()).toBe('Tue 15 Dec 9:00')
      expect(getComputedStyle(when).display).toBe('inline-flex')
      expect(getComputedStyle(when).alignItems).toBe('center')
    }
  })

  it('preserves only dated cached values offline and retries to a successful empty response', async () => {
    await loadHealthMetrics({ force: true })
    expect(JSON.parse(localStorage.getItem(HEALTH_CACHE_KEY)).data).toEqual(healthData)
    api.mockRejectedValueOnce(new Error('offline'))
    await loadHealthMetrics({ force: true })
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-20T17:05:00Z'))
    await render(<LiveHealth />)
    expect(host.textContent).toContain('Janus is unavailable')
    expect(host.textContent).toContain('Saved on')
    expect(section('Steps').textContent).not.toContain('Today, partial')
    expect(section('Steps').textContent).toContain('Average 3,000 per day')
    expect(section('Weight & body fat').textContent).toContain('72.45')
    api.mockResolvedValueOnce({ ...healthData, daily: [], body: { weight: [], bodyFat: [] } })
    await click('Retry')
    expect(host.textContent).toContain('There’s no health data from Janus yet.')
    expect(host.textContent).not.toContain('72.45')
  })

  it('keeps an older weigh-in in the summary without adding it to the chart', async () => {
    await setLang('es')
    const body = { ...healthData.body, weight: [], latestWeight: { d: '2026-08-20', kg: 72.45 } }
    await render(<Health S={S} health={{ ...ready, data: { ...healthData, body } }} />)
    expect(section('Peso y grasa').textContent).toMatch(/72,45 kg.*18,8.*Último pesaje.*20.*ago/s)
    expect(chart('Peso')).toBeNull()
    expect(chart('Porcentaje de grasa')).toBeTruthy()
  })
})
