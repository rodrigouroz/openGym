// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { DESKTOP_QUERY, getScrollHost, getScrollPosition, isPageLocked, setScrollPosition } from './page-scroll.js'

afterEach(() => {
  document.getElementById('app-scroll')?.remove()
  document.body.style.position = ''
  vi.restoreAllMocks()
})

it('selects the current scroll host and reads, writes, and checks its position and lock', () => {
  const desktop = { matches: false }
  vi.spyOn(window, 'matchMedia').mockReturnValue(desktop)
  const scrollTo = vi.spyOn(window, 'scrollTo')
  const page = document.body.appendChild(document.createElement('div'))
  page.id = 'app-scroll'

  expect(getScrollHost()).toBe(page)
  expect(window.matchMedia).toHaveBeenCalledWith(DESKTOP_QUERY)
  setScrollPosition(170)
  expect(getScrollPosition()).toBe(170)
  expect(scrollTo).not.toHaveBeenCalled()
  expect(isPageLocked()).toBe(false)
  page.classList.add('app-scroll-locked')
  expect(isPageLocked()).toBe(true)

  desktop.matches = true
  expect(getScrollHost()).toBe(window)
  expect(isPageLocked()).toBe(false)
  setScrollPosition(240)
  expect(scrollTo).toHaveBeenCalledWith({ top: 240, left: 0, behavior: 'instant' })
  expect(getScrollPosition()).toBe(240)
  document.body.style.position = 'fixed'
  expect(isPageLocked()).toBe(true)
})

it('falls back to the window without a wrapper or matchMedia', () => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false })
  expect(getScrollHost()).toBe(window)
  const page = document.body.appendChild(document.createElement('div'))
  page.id = 'app-scroll'
  window.matchMedia.mockReturnValue(undefined)
  expect(getScrollHost()).toBe(window)
})
