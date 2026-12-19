export const DESKTOP_QUERY = '(min-width: 1000px)'
export const SCROLL_LOCK_CLASS = 'app-scroll-locked'

export function getScrollHost() {
  const desktop = window.matchMedia?.(DESKTOP_QUERY)
  return (!desktop || desktop.matches ? null : document.getElementById('app-scroll')) || window
}

export function getScrollPosition(host = getScrollHost()) {
  return (host === window ? window.scrollY : host.scrollTop) || 0
}

export function setScrollPosition(top, host = getScrollHost()) {
  if (host === window) window.scrollTo({ top, left: window.scrollX || 0, behavior: 'instant' })
  else host.scrollTop = top
}

export function isPageLocked(host = getScrollHost()) {
  return host === window
    ? document.body.style.position === 'fixed'
    : host.classList.contains(SCROLL_LOCK_CLASS)
}
