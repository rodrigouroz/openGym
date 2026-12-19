// @vitest-environment happy-dom
// The route's scroll restore on the very first load. A fresh load arrives as a POP with nothing
// remembered, and used to scroll to the top a frame later — on top of a scroll a view had made on
// mount (the superset card centring its row, views/Workout.jsx), cutting a smooth scroll off. It
// goes to the top now, in the same pass, so a view's own scroll runs after it and stands.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.jsx'
import { nav } from './lib/nav.js'
import { DESKTOP_QUERY } from './lib/page-scroll.js'
import { DEF, useStore } from './store/useStore.js'

vi.mock('./lib/sound.js', () => ({ setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn() }))
vi.mock('./lib/api.js', async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, api: vi.fn(() => Promise.resolve({})), beacon: vi.fn() }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, originalStore, frames, desktop
beforeEach(() => {
  originalStore = useStore.getState()
  useStore.setState({ S: structuredClone(DEF), ready: false, boot: vi.fn() })
  history.replaceState({ idx: 0, key: 'start' }, '', '#/home')
  desktop = Object.assign(new EventTarget(), { matches: true })
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation(query => query === DESKTOP_QUERY ? desktop : matchMedia(query))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  frames = []
  window.scrollTo(0, 400)
  vi.spyOn(window, 'scrollTo')
  // Frames never run on their own here: what is asked for now is all that has landed.
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { frames.push(cb); return frames.length })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames[id - 1] = null })
})
afterEach(() => {
  if (root) act(() => root.unmount())
  host.remove()
  useStore.setState(originalStore)
  vi.restoreAllMocks()
})

const mount = () => act(async () => { root.render(<App />) })
const page = () => host.querySelector('#app-scroll')
const pop = (path, key) => act(() => {
  history.replaceState({ idx: 0, key }, '', `#${path}`)
  window.dispatchEvent(new PopStateEvent('popstate'))
})
const flushFrames = () => act(() => frames.splice(0).forEach(cb => cb?.()))
const resize = matches => {
  desktop.matches = matches
  desktop.dispatchEvent(new Event('change'))
}

describe.each(['mobile', 'desktop'])('%s routing', mode => {
  it('resets immediately for initial load, PUSH and REPLACE, and restores a different route on POP', async () => {
    desktop.matches = mode === 'desktop'
    const scrollTop = vi.spyOn(Element.prototype, 'scrollTop', 'set')
    await mount()
    const wrapper = page()
    const scroll = (y, report = true) => {
      if (desktop.matches) window.scrollTo(0, y)
      else wrapper.scrollTop = y
      if (report) (desktop.matches ? window : wrapper).dispatchEvent(new Event('scroll'))
    }
    const position = () => desktop.matches ? window.scrollY : wrapper.scrollTop
    if (desktop.matches) expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' })
    else expect(scrollTop).toHaveBeenCalledWith(0)
    scroll(210)
    flushFrames()
    expect(position()).toBe(210)

    await act(async () => useStore.setState({ ready: true }))
    expect(page()).toBe(wrapper)
    act(() => nav('/stats'))
    expect(page()).toBe(wrapper)
    expect(position()).toBe(0)
    scroll(120)
    act(() => nav('/stats', { replace: true }))
    expect(position()).toBe(0)

    pop('/home', 'start')
    expect(position()).toBe(0)
    flushFrames()
    expect(position()).toBe(210)

    scroll(180, false)
    pop('/home', 'sheet-closed')
    flushFrames()
    expect(position()).toBe(180)
  })
})

it('moves the listener and position when crossing the breakpoint, then detaches on unmount', async () => {
  desktop.matches = false
  await mount()
  const wrapper = page()
  const removeMobile = vi.spyOn(wrapper, 'removeEventListener')
  const removeDesktop = vi.spyOn(window, 'removeEventListener')
  const removeMedia = vi.spyOn(desktop, 'removeEventListener')
  wrapper.scrollTop = 170
  wrapper.dispatchEvent(new Event('scroll'))
  wrapper.scrollTop = 0 // Layout can clamp the old host before matchMedia fires.
  resize(true)
  expect(window.scrollY).toBe(170)
  expect(removeMobile).toHaveBeenCalledWith('scroll', expect.any(Function))
  window.scrollTo(0, 125)
  window.dispatchEvent(new Event('scroll'))
  resize(false)
  expect(wrapper.scrollTop).toBe(125)
  expect(removeDesktop).toHaveBeenCalledWith('scroll', expect.any(Function))
  act(() => root.unmount())
  root = null
  expect(removeMedia).toHaveBeenCalledWith('change', expect.any(Function))
  expect(removeMobile.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(2)
})
