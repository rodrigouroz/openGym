import { Component, createRef } from 'react'
import { getScrollHost, getScrollPosition, isPageLocked, setScrollPosition } from '../lib/page-scroll.js'

// A layout-effect cleanup is too late to measure the old DOM. React's snapshot lifecycle
// brackets the collapse itself, including changes made while the Layout sheet locks the page.
export default class WorkoutScrollAnchor extends Component {
  root = createRef()
  leadingSpace = null

  getSnapshotBeforeUpdate(prev) {
    if (prev.collapsed === this.props.collapsed) return null
    const root = this.root.current
    const host = getScrollHost()
    const viewportTop = host === window ? 0 : host.getBoundingClientRect().top
    const viewportBottom = host === window ? window.innerHeight : viewportTop + host.clientHeight
    const top = Math.max(viewportTop, root.querySelector('.whdr')?.getBoundingClientRect().bottom || 0)
    const collapsing = new Set(this.props.collapsed.split(',').filter(k => !prev.collapsed.split(',').includes(k)))
    const visible = [...root.querySelectorAll('.wl-unit')].filter(el => {
      const rect = el.getBoundingClientRect()
      return rect.bottom > top && rect.top < viewportBottom
    })
    // If the content at the top is itself disappearing, hold the next surviving tile in
    // place instead. A summary already collapsed is a perfectly good anchor too.
    const anchor = visible.find(el => !collapsing.has(el.dataset.unitKey)) || visible[0]
    return anchor ? { anchor, top: anchor.getBoundingClientRect().top } : null
  }

  componentDidUpdate(prev, state, snapshot) {
    if (!snapshot) return
    const root = this.root.current
    if (this.leadingSpace) this.leadingSpace.style.marginTop = ''
    this.leadingSpace = null
    if (!snapshot.anchor.isConnected) { root.style.paddingBottom = ''; return }
    const body = document.body
    const host = getScrollHost()
    const pinned = host === window && isPageLocked(host)
    const delta = snapshot.anchor.getBoundingClientRect().top - snapshot.top
    const y = pinned ? -(parseFloat(body.style.top) || 0) : getScrollPosition(host)
    const target = Math.max(0, y + delta)
    // At the page start we cannot scroll to a negative offset. Keep the minimum gap
    // before the surviving tile instead; a later expansion reclaims it.
    if (y + delta < 0) {
      snapshot.anchor.style.marginTop = `${-(y + delta)}px`
      this.leadingSpace = snapshot.anchor
    }
    // Collapsing near the page end can clamp the position before we restore it. Keep only the
    // trailing space needed to hold this viewport; a later expansion can reclaim it.
    const oldSpace = parseFloat(root.style.paddingBottom) || 0
    const viewportHeight = host === window ? window.innerHeight : host.clientHeight
    let scrollHeight = host === window ? Math.max(body.scrollHeight, document.documentElement.scrollHeight) : host.scrollHeight
    // scrollHeight is floored to clientHeight even when the route itself is shorter.
    if (host !== window && scrollHeight === viewportHeight) scrollHeight = host.firstElementChild.offsetHeight
    const space = host !== window && !target ? 0 : Math.max(0, target + viewportHeight - (scrollHeight - oldSpace))
    root.style.paddingBottom = space ? `${space}px` : ''
    if (pinned) body.style.top = `${-target}px`
    else if (delta || oldSpace !== space) {
      setScrollPosition(target, host)
      // A sheet must preserve the newer position, including across a breakpoint change.
      window.dispatchEvent(new Event('workout-scroll-anchor'))
    }
  }

  render() {
    return <div ref={this.root} className="narrow" style={{ overflowAnchor: this.props.enabled ? 'none' : undefined }}>{this.props.children}</div>
  }
}
